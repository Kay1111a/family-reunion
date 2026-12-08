"""Exercise the shipped website or the packaged WebView2 window on synthetic records."""
import argparse
import contextlib
import ctypes
from ctypes import wintypes
import functools
import io
import shutil
import tarfile
import http.server
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import urllib.request
import xml.etree.ElementTree as ET

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with (ROOT / "Cargo.toml").open("rb") as manifest:
    VERSION = tomllib.load(manifest)["workspace"]["package"]["version"]
with (ROOT / "desktop/Cargo.toml").open("rb") as manifest:
    DESKTOP_VERSION = tomllib.load(manifest)["package"]["version"]
FIXTURE = b"""0 HEAD
1 SOUR ReunionTest
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @A@ INDI
1 NAME Ada /Visit/
1 SEX F
1 BIRT
2 DATE ABT 1940
0 @B@ INDI
1 NAME Lee /Visit/
0 @C@ INDI
1 NAME Sam /Visit/
0 @F@ FAM
1 WIFE @A@
1 HUSB @B@
1 CHIL @C@
0 TRLR
"""


@contextlib.contextmanager
def local_site(directory=ROOT / "dist"):

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *_):
            pass
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(Quiet, directory=str(directory)))
    with server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield "http://127.0.0.1:" + str(server.server_port) + "/"
        finally:
            server.shutdown()


def native_window(pw, scratch):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    file_info = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
         "$file = Get-Item -LiteralPath 'dist/downloads/Family-Reunion.exe'; "
         "$file.VersionInfo.FileVersion; $file.VersionInfo.ProductVersion; "
         "Add-Type -AssemblyName System.Drawing; "
         "$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($file.FullName); "
         "$bitmap = $icon.ToBitmap(); "
         # Sample the F stem in the packaged crest.
         "$x = [int][Math]::Floor(17 * $bitmap.Width / 64); "
         "$y = [int][Math]::Floor(25 * $bitmap.Height / 64); "
         "'{0:X6}' -f ($bitmap.GetPixel($x, $y).ToArgb() -band 0xffffff)"],
        cwd=ROOT, text=True).splitlines()
    assert file_info == [DESKTOP_VERSION, DESKTOP_VERSION, "F7EDD4"], file_info
    env = dict(os.environ, LOCALAPPDATA=str(scratch), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=
               "--remote-debugging-port=" + str(port))
    subprocess.run([str(ROOT / "dist/downloads/Family-Reunion.exe")], env=env, check=True, timeout=30)
    endpoint = "http://127.0.0.1:" + str(port)
    deadline = time.monotonic() + 100
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(endpoint + "/json/version", timeout=2):
                break
        except OSError:
            time.sleep(1)
    else:
        raise RuntimeError("The shipped Windows executable did not open its WebView2 window.")
    verify_native_icons()
    browser = pw.chromium.connect_over_cdp(endpoint)
    ctx = browser.contexts[0]
    page = ctx.pages[0] if ctx.pages else ctx.wait_for_event("page")
    return browser, page


def verify_native_icons():
    user32 = ctypes.WinDLL("user32")
    find = user32.FindWindowW
    find.argtypes = (wintypes.LPCWSTR, wintypes.LPCWSTR)
    find.restype = wintypes.HWND
    window = find(None, "Family Reunion")
    assert window, "Family Reunion window was not found"

    get_icon = user32.SendMessageTimeoutW
    get_icon.argtypes = (
        wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
        wintypes.UINT, wintypes.UINT, ctypes.POINTER(ctypes.c_size_t),
    )
    get_icon.restype = ctypes.c_ssize_t
    for kind, surface in [(0, "window"), (1, "taskbar")]:
        icon = ctypes.c_size_t()
        # WM_GETICON with SMTO_ABORTIFHUNG
        sent = get_icon(window, 0x007F, kind, 0, 0x0002, 5000, ctypes.byref(icon))
        assert sent and icon.value, f"Missing Family Reunion {surface} icon"


def archive_call(page, cmd, payload=None):
    return page.evaluate("async ([cmd,p]) => (await import('./api.js')).call(cmd,p)", [cmd,payload or {}])


def upgrade_archive(browser, scratch, ref):
    data = subprocess.check_output(["git", "archive", ref, "dist", ":(exclude)dist/downloads"], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        archive.extractall(scratch, filter="data")
    site = scratch / "dist"
    with local_site(site) as url:
        page = browser.new_page()
        page.goto(url)
        expect(page.locator("#folder-page")).to_be_visible()
        if not archive_call(page, "archive")["stats"]["people"]:
            for id, given in [("p05", "Relative"), ("p06", "Partner")]:
                archive_call(page, "save_person", {
                    "id": id, "given": given, "surname": "Earlier archive", "gender": "other"
                })
            archive_call(page, "add_relationship", {"kind":"spouse", "a":"p05", "b":"p06"})
        saved = archive_call(page, "save_person", {"given":"Earlier", "surname":"Fixture",
            "gender":"other", "links":[{"id":"p05","type":"child"}]})
        shutil.copytree(ROOT / "dist", site, dirs_exist_ok=True, ignore=shutil.ignore_patterns("downloads","qa*"))
        page.reload()
        expect(page.locator("#folder-page")).to_be_visible()
        record = archive_call(page, "get_person", {"id":saved["id"]})
        assert record["person"]["given"] == "Earlier" and record["person"]["sibling_order"] is None
        assert any(r["id"] == "p05" and r["relation"] == "Child" for r in record["relatives"])
        old = archive_call(page, "get_person", {"id":"p05"})
        assert any(r["relation"] == "Spouse" and r["spouse_order"] is None for r in old["relatives"])
        page.close()


def exercise(page, scratch, version=VERSION):
    windows = version == DESKTOP_VERSION
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    dialog = page.locator("#modal")
    def gedcom(action):
        page.locator("#heading-actions summary").filter(has_text="GEDCOM").click()
        page.locator('[data-action="' + action + '"]').click()
    def add(role, given, position=None):
        page.locator(".relative-tools summary").click()
        page.locator('[data-action="add-' + role + '"]').click()
        dialog.locator('[name="given"]').fill(given)
        dialog.locator('[name="surname"]').fill("Visit")
        if position:
            choices = dialog.get_by_label("Spouse order")
            assert choices.locator("option").all_text_contents()[1:4] == [
                "1st " + role, "2nd " + role, "3rd " + role
            ]
            choices.select_option(str(position))
        dialog.get_by_role("button", name="Add person", exact=True).click()
        expect(dialog).not_to_be_visible()
        expect(page.locator(".record-name")).to_have_text(given + " Visit")
    def connection(query):
        page.locator('[data-action="connection"]').click()
        dialog.locator("#connection-search").fill(query)
        dialog.locator("#connection-matches button").filter(has_text=query).first.click()

    try:
        expect(page.locator("#app-version")).to_have_text("Version " + version, timeout=20000)
        expect(page.locator("#folder-page")).to_be_visible()
    except AssertionError:
        print("Archive startup messages:", page.locator("#tree-empty, #toast").all_text_contents(), flush=True)
        raise
    before = archive_call(page,"archive")["stats"]["people"]
    assert before == 0, "Fresh archive must contain no sample people"
    assert archive_call(page,"archive")["stats"]["sample_count"] == 0
    def preview():
        gedcom("import-gedcom")
        f = dialog.locator("input[type=file]")
        f.set_input_files({"name":"visit.ged","mimeType":"application/octet-stream","buffer":b"invalid"})
        expect(dialog.locator("#ged-preview")).to_contain_text("Invalid GEDCOM")
        expect(dialog.get_by_role("button", name="Import people")).to_be_disabled()
        f.set_input_files({"name":"visit.ged","mimeType":"application/octet-stream","buffer":FIXTURE})
        expect(dialog.locator("#ged-preview")).to_contain_text("3 people · 3 relationships")
    preview()
    assert archive_call(page,"archive")["stats"]["people"] == before
    dialog.get_by_label("Family group name").fill("Visit family")
    dialog.get_by_role("button", name="Import people").click()
    expect(page.locator("#title")).to_have_text("Visit family")
    imported = archive_call(page,"search",{"q":"Visit"})["persons"]
    ada = next(p for p in imported if p["given"] == "Ada")
    group = archive_call(page,"list_families")
    visit_group = next(g for g in group if g["name"] == "Visit family")["id"]
    def new_folder(name, with_group=False):
        page.locator('[data-tab="reunions"]:visible').first.click()
        page.get_by_role("button",name="New folder",exact=True).click()
        dialog.get_by_label("Folder name").fill(name)
        if windows:
            expect(dialog.get_by_label("Reunion type")).to_have_count(0)
        else:
            expect(dialog.get_by_label("Reunion type")).to_have_value("Family reunion")
        if with_group:
            dialog.get_by_label("Visit family").check()
        dialog.get_by_role("button",name="Create folder",exact=True).click()
        expect(dialog).not_to_be_visible()
        return next(f for f in archive_call(page,"list_reunions") if f["name"] == name)
    keep = new_folder("Keep this reunion", True)
    if windows:
        assert keep["kind"] == "Family reunion"
        archive_call(page, "update_reunion", {
            "id": keep["id"], "name": keep["name"], "kind": "Clan reunion", "version": keep["version"]
        })
        page.reload()
        expect(page.locator("#title")).to_have_text(keep["name"])
        expect(page.locator("#family-kicker")).to_be_hidden()
        page.locator("#folder-nav summary").click()
        page.get_by_role("button", name="Edit folder", exact=True).click()
        expect(dialog.get_by_label("Reunion type")).to_have_count(0)
        expect(dialog.get_by_label("Visit family")).to_be_checked()
        dialog.get_by_label("Folder name").fill("Renamed reunion")
        dialog.get_by_role("button", name="Save changes").click()
        expect(dialog).not_to_be_visible()
        saved = next(f for f in archive_call(page, "list_reunions") if f["id"] == keep["id"])
        assert saved["name"] == "Renamed reunion" and saved["kind"] == "Clan reunion"
        assert saved["group_ids"] == [visit_group]
        page.get_by_role("button", name="All reunions").click()
        tile = page.locator(".folder-card").filter(has_text="Renamed reunion")
        expect(tile).to_be_visible()
        expect(tile).not_to_contain_text("Clan reunion")
        print("Passed: Windows folder forms use the name and family groups and preserve older folders.", flush=True)
    empty = new_folder("Mistaken empty folder")
    page.get_by_role("button",name="All reunions").click()
    delete_empty = page.get_by_role("button",name="Delete folder Mistaken empty folder")
    delete_empty.click()
    expect(dialog.get_by_role("heading")).to_have_text("Delete Mistaken empty folder?")
    dialog.get_by_role("button",name="Cancel").click()
    expect(delete_empty).to_be_visible()
    delete_empty.click()
    dialog.get_by_role("button",name="Delete folder",exact=True).click()
    expect(delete_empty).to_have_count(0)
    populated = new_folder("Mistaken populated folder", True)
    archive_call(page,"set_reunion_founders",{"reunion_id":populated["id"],"ids":[ada["id"]]})
    page.locator("#folder-nav summary").click()
    page.get_by_role("button",name="Delete folder",exact=True).click()
    expect(dialog.get_by_role("heading")).to_have_text("Delete Mistaken populated folder?")
    dialog.get_by_role("button",name="Delete folder",exact=True).click()
    expect(page.locator("#title")).to_have_text("Reunions")
    folders = archive_call(page,"list_reunions")
    assert empty["id"] not in [f["id"] for f in folders]
    assert populated["id"] not in [f["id"] for f in folders]
    assert next(f for f in folders if f["id"] == keep["id"])["group_ids"] == [visit_group]
    assert archive_call(page,"get_person",{"id":ada["id"]})["person"]["given"] == "Ada"
    assert len(archive_call(page,"get_family_tree",{"group_id":visit_group})["persons"]) == 3
    # Search is the normal entry point for jumping to any record across folders.
    page.locator('[data-tab="search"]:visible').first.click()
    box = page.locator("#search-page input")
    box.fill("Ada Visit")
    page.locator("#search-page [data-jump]").first.click()
    expect(page.locator(".record-name")).to_have_text("Ada Visit")
    add("child","Nova")
    add("sibling","Mira")
    connection("Nova Visit")
    expect(dialog.locator(".connection-path li")).to_have_count(2)
    expect(dialog.locator(".connection-path")).to_contain_text("sibling")
    dialog.get_by_role("button", name="Close dialog").click()
    add("husband","Emery", 2)
    emery = archive_call(page,"search",{"q":"Emery Visit"})["persons"][0]
    mira = archive_call(page,"search",{"q":"Mira Visit"})["persons"][0]
    def spouse(person, relative):
        record = archive_call(page,"get_person",{"id":person["id"]})
        return next(r for r in record["relatives"] if r["id"] == relative["id"])
    assert spouse(mira, emery)["spouse_order"] == 2
    assert spouse(mira, emery)["spouse_role"] == "husband"
    page.locator('[data-action="edit-person"]').click()
    wife = dialog.locator(".lookup-row").filter(has_text="Mira Visit")
    wife.get_by_role("combobox",name="Relationship of Mira Visit").select_option("wife")
    order = wife.get_by_label("Spouse order")
    assert order.locator("option").all_text_contents()[1:4] == ["1st wife","2nd wife","3rd wife"]
    order.select_option("3")
    died = dialog.get_by_label("Death year")
    expect(died).to_be_hidden()
    dialog.get_by_label("Deceased").check()
    expect(died).to_be_visible()
    died.fill("2005")
    dialog.get_by_role("button",name="Save changes").click()
    expect(dialog).not_to_be_visible()
    expect(page.locator(".facts")).to_contain_text("†")
    expect(page.locator(".facts")).to_contain_text("2005")
    expect(page.locator(".relative").filter(has_text="Mira Visit")).to_contain_text("3rd wife")
    page.locator('[data-action="edit-person"]').click()
    expect(died).to_have_value("2005")
    dialog.get_by_label("Deceased").uncheck()
    expect(died).to_be_hidden()
    expect(died).to_be_disabled()
    dialog.get_by_role("button",name="Save changes").click()
    expect(dialog).not_to_be_visible()
    expect(page.locator(".facts")).not_to_contain_text("2005")
    expect(page.locator(".facts")).not_to_contain_text("†")
    assert spouse(emery, mira)["spouse_order"] == 3
    assert spouse(mira, emery)["spouse_order"] == 2
    connection("Mira Visit")
    expect(dialog.locator(".connection-path")).to_contain_text("partner")
    dialog.get_by_label("Include partners").uncheck()
    expect(dialog.locator("#connection-result")).to_contain_text("No recorded path")
    dialog.get_by_role("button", name="Close dialog").click()
    add("parent","Alex")
    # Link an existing person through the actual edit dropdown, without adding a parent.
    page.locator('[data-action="edit-person"]').click()
    dialog.get_by_label("Middle name", exact=True).fill("River")
    dialog.get_by_label("Nickname or alternate name").fill("Pip")
    order = dialog.locator('[name="sibling_order"]')
    assert order.locator('option').all_text_contents()[1:5] == ["1st","2nd","3rd","4th"]
    order.select_option("custom")
    custom = dialog.get_by_label("Sibling position")
    custom.fill("0")
    assert not custom.evaluate("(el) => el.checkValidity()")
    custom.fill("23")
    dialog.locator("#link-person").click()
    new_link = dialog.locator(".lookup-row").last
    new_link.get_by_label("Relationship to this person").select_option("sibling")
    lookup = new_link.get_by_role("combobox",name="Find relative")
    lookup.fill("Ada Visit")
    option = new_link.locator('datalist option[value^="Ada Visit"]')
    option.first.wait_for(state="attached")
    lookup.fill(option.first.get_attribute("value"))
    dialog.get_by_role("button",name="Save changes").click()
    expect(dialog).not_to_be_visible()
    expect(page.locator(".record-name")).to_have_text("Alex River “Pip” Visit")
    expect(page.locator(".facts")).to_contain_text("23rd")
    alex = archive_call(page,"search",{"q":"Pip River"})["persons"][0]
    assert alex["sibling_order"] == 23
    page.locator('[data-action="edit-person"]').click()
    row = dialog.locator(".lookup-row").filter(has_text="Ada Visit")
    relation = row.get_by_role("combobox",name="Relationship of Ada Visit")
    assert relation.input_value() == "sibling"
    relation.select_option("other")
    dialog.get_by_role("button",name="Save changes").click()
    expect(dialog).not_to_be_visible()
    relatives = archive_call(page,"get_person",{"id":alex["id"]})["relatives"]
    assert [r["relation"] for r in relatives if r["id"] == ada["id"]] == ["Other relative"]
    page.locator('[data-action="edit-person"]').click()
    dialog.locator(".lookup-row").filter(has_text="Ada Visit").get_by_role("button").click()
    dialog.get_by_role("button",name="Save changes").click()
    expect(dialog).not_to_be_visible()
    assert all(r["id"] != ada["id"] for r in archive_call(page,"get_person",{"id":alex["id"]})["relatives"])
    assert archive_call(page,"get_person",{"id":ada["id"]})["person"]["given"] == "Ada"
    page.locator('[data-tab="whole"]:visible').first.click()
    with page.expect_download(timeout=25000) as info:
        gedcom("export-gedcom")
    out = scratch / "export.ged"
    info.value.save_as(out)
    text = out.read_text(encoding="utf-8")
    assert "2 VERS 5.5.1" in text and text.count(" INDI\n") == before + 7
    assert "2 NICK Pip" in text and "1 _SIBORDER 23" in text and "2 RELA sibling" in text
    assert "Nova /Visit/" in text and text.rstrip().endswith("0 TRLR")
    assert "2 _SPOUSE_ROLE husband" in text and "2 _SPOUSE_ORDER 2" in text
    assert "2 _SPOUSE_ROLE wife" in text and "2 _SPOUSE_ORDER 3" in text
    assert "2005" not in text
    preview()
    dialog.get_by_role("button", name="Import people").click()
    expect(dialog).not_to_be_visible()
    expect(page.locator("#toast")).to_contain_text("already imported")
    page.reload()
    expect(page.locator("#title")).to_be_visible()
    assert archive_call(page,"archive")["stats"]["people"] == before + 7
    assert spouse(emery, mira)["spouse_order"] == 3
    assert populated["id"] not in [f["id"] for f in archive_call(page,"list_reunions")]
    if page.viewport_size:
        page.set_viewport_size({"width":375,"height":750})
        new_folder("Mistaken phone folder")
        page.get_by_role("button",name="All reunions").click()
        phone_delete = page.get_by_role("button",name="Delete folder Mistaken phone folder")
        phone_delete.click()
        dialog.get_by_role("button",name="Delete folder",exact=True).click()
        expect(phone_delete).to_have_count(0)
    assert not errors, errors
    print("Passed: folder deletion and cancel, archive preservation, spouse order, deceased toggle, relative links, GEDCOM and persistence.", flush=True)


def exercise_desktop_layout(page):
    page.set_viewport_size({"width": 1330, "height": 845})
    expect(page.locator("#app-version")).to_have_text("Version " + DESKTOP_VERSION, timeout=20000)
    expect(page.locator("#directory .top-tabs")).to_be_visible()
    logo = page.locator("#directory .brandmark")
    expect(logo).to_be_visible()
    expect(logo).to_have_attribute("src", "assets/reunion-icon.svg")
    assert logo.evaluate("async (img) => { await img.decode(); return img.naturalWidth > 0; }")
    expect(page.locator('link[rel="icon"]')).to_have_attribute("href", "assets/reunion-icon.svg")
    expect(page.locator("#main .desktop-toolbar .add-main")).to_have_text("New folder")
    expect(page.locator("#folder-page .folder-card")).to_be_visible()
    expect(page.locator(".topbar")).to_be_hidden()

    page.get_by_role("button", name="Switch to dark theme").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    page.get_by_role("button", name="Switch to light theme").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")

    page.set_viewport_size({"width": 860, "height": 700})
    expect(page.locator(".topbar .top-tabs")).to_be_visible()
    page.get_by_role("button", name="Open family directory").click()
    expect(page.locator("#directory.open")).to_be_visible()
    page.get_by_role("button", name="Close family directory").click()

    page.set_viewport_size({"width": 390, "height": 740})
    expect(page.get_by_role("navigation", name="Mobile navigation")).to_be_visible()
    expect(page.locator(".topbar .add-main")).to_be_visible()
    assert page.locator("#folder-page").evaluate("(el) => el.scrollWidth <= el.clientWidth")

    page.set_viewport_size({"width": 1330, "height": 845})
    expect(page.locator("#directory .top-tabs")).to_be_visible()
    print("Passed: Windows sidebar, light and dark themes, and compact window navigation.", flush=True)


def exercise_manual_families(page):
    dialog = page.locator("#modal")
    nav = page.locator(".top-tabs")

    def create_person(given, surname):
        page.locator(".add-main").click()
        dialog.get_by_label("Given name").fill(given)
        dialog.get_by_label("Surname", exact=True).fill(surname)
        dialog.get_by_role("button", name="Add person", exact=True).click()
        expect(dialog).to_be_hidden()
        expect(page.locator(".record-name")).to_have_text(given + " " + surname)
        return archive_call(page, "search", {"q": given + " " + surname})["persons"][0]

    nav.get_by_role("button", name="Families", exact=True).click()
    page.locator("#directory [data-action=new-family]").click()
    dialog.get_by_label("Family name").fill("Cedar group")
    dialog.get_by_role("button", name="Create family", exact=True).click()
    expect(page.locator("#title")).to_have_text("Cedar group")
    expect(dialog).to_be_hidden()
    before = archive_call(page, "list_families")
    group = next(g for g in before if g["name"] == "Cedar group")
    member = create_person("Rowan", "Vale")
    assert member["home_group"] == group["id"]
    expect(page.locator("#inspector .family-chip")).to_have_text("Cedar group")

    nav.get_by_role("button", name="Whole family", exact=True).click()
    loose = create_person("Juniper", "Hill")
    assert loose["home_group"] is None
    expect(page.locator("#inspector .family-chip")).to_have_count(0)
    assert [g["id"] for g in archive_call(page, "list_families")] == [g["id"] for g in before]
    print("Passed: adding people keeps the selected Windows family or leaves them ungrouped.", flush=True)


def exercise_ordered_couple(page, scratch):
    group_id = archive_call(page, "create_family", {"name": "Elm layout"})["id"]
    for id, given, surname, order in [
        ("couple-a", "Alex", "Pine", None),
        ("couple-y", "Noor", "Elm", 2),
        ("couple-z", "Mira", "Elm", None),
        ("couple-child", "Jo", "Pine", None),
    ]:
        archive_call(page, "save_person", {
            "id": id, "given": given, "surname": surname, "gender": "other",
            "sibling_order": order, "group_id": group_id,
        })
    for kind, a, b in [
        ("spouse", "couple-z", "couple-a"),
        ("sibling", "couple-z", "couple-y"),
        ("parent", "couple-z", "couple-child"),
        ("parent", "couple-a", "couple-child"),
    ]:
        archive_call(page, "add_relationship", {"kind": kind, "a": a, "b": b})
    folder_id = archive_call(page, "create_reunion", {
        "name": "Elm reunion", "group_ids": [group_id],
    })["id"]
    archive_call(page, "set_reunion_founders", {
        "reunion_id": folder_id, "ids": ["couple-z", "couple-y"],
    })

    page.locator('[data-tab="search"]:visible').first.click()
    page.locator("#query").fill("Mira Elm")
    page.locator(".result").filter(has_text="Mira Elm").click()
    page.locator('[data-action="edit-person"]').click()
    dialog = page.locator("#modal")
    dialog.get_by_label("Sibling order").select_option("1")
    dialog.get_by_label("Relationship of Alex Pine").select_option("husband")
    dialog.get_by_role("button", name="Save changes").click()
    expect(dialog).to_be_hidden()

    ns = {"svg": "http://www.w3.org/2000/svg"}

    def verify_export(view, descendants_below=False):
        with page.expect_download(timeout=25000) as info:
            page.get_by_text("Export tree", exact=True).click()
            page.get_by_role("button", name="SVG vector").click()
        out = scratch / (view + ".svg")
        info.value.save_as(out)
        svg = ET.parse(out).getroot()
        cards = {}
        for card in svg.findall("./svg:g[@transform]", ns):
            labels = [node.text for node in card.findall("svg:text", ns)]
            if labels:
                xy = card.get("transform").removeprefix("translate(").removesuffix(")")
                cards[labels[0]] = (list(map(float, xy.split())), labels)
        (first_x, first_y), first_labels = cards["Mira Elm"]
        (husband_x, husband_y), husband_labels = cards["Alex Pine"]
        (second_x, second_y), second_labels = cards["Noor Elm"]
        assert first_x < husband_x < second_x and first_y == husband_y == second_y, (view, cards)
        assert "1st child" in first_labels and "Husband" in husband_labels, (view, cards)
        assert "2nd child" in second_labels, (view, cards)
        child_y = cards["Jo Pine"][0][1]
        assert (child_y > first_y) if descendants_below else (child_y < first_y), (view, cards)
        gold_lines = svg.findall("./svg:path[@stroke='#C9A96A']", ns)
        assert sum(d.get("d").endswith(f" H {husband_x:g}") for d in gold_lines) == 2

    page.locator('[data-tab="whole"]:visible').first.click()
    verify_export("whole-tree")
    page.locator(f'#directory [data-family="{group_id}"]').click()
    verify_export("family-tree")
    page.locator('[data-tab="reunions"]:visible').first.click()
    page.locator(".folder-card").filter(has_text="Elm reunion").click()
    page.get_by_role("button", name="Whole families", exact=True).click()
    verify_export("folder-families")
    page.get_by_role("button", name="Sibling branches", exact=True).click()
    page.get_by_label("Show spouses").check()
    verify_export("sibling-branches", descendants_below=True)
    print("Passed: sibling order leads the couple and the husband stays beside her in each Windows tree and SVG.", flush=True)


def exercise_concurrent_editor(page):
    page.locator('[data-tab="search"]:visible').first.click()
    page.locator("#query").fill("Ada Visit")
    page.locator(".result").filter(has_text="Ada Visit").click()
    page.locator('[data-action="edit-person"]').click()
    dialog = page.locator("#modal")
    dialog.get_by_label("Occupation").fill("Local draft")

    # A second save reaching the same archive while this editor is open.
    result = archive_call(page, "search", {"q": "Ada Visit"})["persons"][0]
    record = archive_call(page, "get_person", {"id": result["id"]})["person"]
    archive_call(page, "update_person", {**record, "place": "Saved elsewhere"})
    dialog.get_by_role("button", name="Save changes").click()
    expect(dialog.locator(".error")).to_contain_text("changed after you opened the editor")
    expect(dialog.get_by_label("Occupation")).to_have_value("Local draft")
    assert archive_call(page, "get_person", {"id": record["id"]})["person"]["place"] == "Saved elsewhere"

    dialog.get_by_role("button", name="Cancel").click()
    page.locator('[data-action="edit-person"]').click()
    expect(dialog.get_by_label("Place")).to_have_value("Saved elsewhere")
    dialog.get_by_label("Occupation").fill("Updated after reopening")
    dialog.get_by_role("button", name="Save changes").click()
    expect(dialog).to_be_hidden()
    current = archive_call(page, "get_person", {"id": record["id"]})["person"]
    assert current["place"] == "Saved elsewhere" and current["occupation"] == "Updated after reopening"
    print("Passed: concurrent saves preserve the newer record and reopen with the latest values.", flush=True)


def exercise_search_paging(page):
    group = archive_call(page, "create_family", {"name": "Paging QA"})
    people = [
        {"id": f"paging-{i:03}", "given": f"Guest {i:03}", "surname": "Pagefixture", "gender": "other"}
        for i in range(160)
    ]
    archive_call(page, "import_workbook", {"group_id": group["id"], "persons": people})
    page.locator('[data-tab="search"]:visible').first.click()
    page.locator("#query").fill("Pagefixture")
    expect(page.locator("#results-count")).to_have_text("160 results")
    rows = page.locator("#results .result")
    expect(rows).to_have_count(75)
    more = page.locator('[data-action="more-results"]')
    more.evaluate("(button) => { button.click(); button.click(); }")
    expect(rows).to_have_count(150)
    more.click()
    expect(rows).to_have_count(160)
    assert rows.evaluate_all("(nodes) => nodes.map(n => n.dataset.jump)") == [p["id"] for p in people]
    expect(more).to_have_count(0)
    print("Passed: rapid pagination returns all 160 unique results in order.", flush=True)


def exercise_scope_loading(page):
    group = archive_call(page, "create_family", {"name": "Waiting for this family"})
    archive_call(page, "save_person", {
        "given": "Last", "surname": "Fixture", "gender": "other", "group_id": group["id"]
    })
    page.reload()
    page.locator('[data-tab="search"]:visible').first.click()
    page.locator("#query").fill("Ada Visit")
    page.locator(".result").filter(has_text="Ada Visit").click()
    expect(page.locator(".record-name")).to_have_text("Ada Visit")
    def hold_reads(*commands):
        page.evaluate("""(commands) => {
            const send = Worker.prototype.postMessage;
            const pending = new Set(commands);
            window.releaseRead = {};
            Worker.prototype.postMessage = function (message, ...options) {
                if (!pending.delete(message.cmd)) return send.call(this, message, ...options);
                window.releaseRead[message.cmd] = (error) => {
                    if (error) this.dispatchEvent(new MessageEvent('message', {
                        data: { id: message.id, error }
                    }));
                    else send.call(this, message, ...options);
                };
                if (!pending.size) Worker.prototype.postMessage = send;
            };
        }""", list(commands))
    def delay_family_read(hold_editor=False):
        hold_reads(*(["get_family_tree", "get_person"] if hold_editor else ["get_family_tree"]))
        if hold_editor:
            page.locator('[data-action="edit-person"]').click()
            page.wait_for_function("typeof window.releaseRead.get_person === 'function'")
        page.locator("#groups").get_by_role("button", name="Waiting for this family").click()
        page.wait_for_function("typeof window.releaseRead.get_family_tree === 'function'")
    delay_family_read(hold_editor=True)
    try:
        expect(page.locator("#title")).to_have_text("Waiting for this family")
        expect(page.locator("#tree-loading")).to_be_visible()
        expect(page.locator("#tree")).to_be_hidden()
        expect(page.locator('[data-action="edit-person"]')).to_have_count(0)
        expect(page.locator('[data-action="excel"]')).to_be_hidden()
        page.evaluate("window.releaseRead.get_person()")
        archive_call(page, "archive")
        expect(page.locator("#modal")).to_be_hidden()
    finally:
        page.evaluate("window.releaseRead.get_family_tree()")
    expect(page.locator(".record-name")).to_have_text("Last Fixture")
    expect(page.locator("#tree-loading")).to_be_hidden()
    delay_family_read()
    page.evaluate("window.releaseRead.get_family_tree('Temporary read error')")
    expect(page.locator("#tree-loading")).to_be_hidden()
    expect(page.locator("#tree-empty")).to_contain_text("Temporary read error")
    page.set_viewport_size({"width": 390, "height": 760})
    expect(page.locator("#tree-loading")).to_be_hidden()
    page.locator("#tree-empty").get_by_role("button", name="Retry").click()
    expect(page.locator(".record-name")).to_have_text("Last Fixture")
    print("Passed: delayed family loads hide old records and recover from a read error.", flush=True)

    hold_reads("get_whole_tree")
    page.locator('[data-tab="whole"]:visible').first.click()
    page.wait_for_function("typeof window.releaseRead.get_whole_tree === 'function'")
    gedcom = page.locator("#heading-actions summary").filter(has_text="GEDCOM")
    try:
        expect(page.locator("#tree-loading")).to_be_visible()
        expect(gedcom).to_have_count(0)
    finally:
        page.evaluate("window.releaseRead.get_whole_tree()")
    gedcom.click()
    expect(page.locator('[data-action="export-gedcom"]')).to_be_visible()
    print("Passed: the GEDCOM menu waits for the whole tree and stays open when clicked.", flush=True)


def extended_browser_checks(browser, scratch):
    stage = scratch / "extended-dist"
    shutil.copytree(ROOT / "dist", stage, ignore=shutil.ignore_patterns("downloads", "qa*"))
    subprocess.run(
        [sys.executable, str(ROOT / "scripts/prepare-browser-checks.py"), "--dist", str(stage)],
        check=True,
    )
    with local_site(stage) as url:
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        for route in ("qa.html?quick", "qa-person-crud.html"):
            page.goto(url + route)
            page.wait_for_function(
                "/^(Passed|Failed) ·/.test(document.title)", timeout=45000
            )
            results = page.locator("#results").inner_text()
            assert page.title().startswith("Passed"), results
            print(route + "\n" + results, flush=True)
        page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--windows", action="store_true")
    parser.add_argument("--url")
    parser.add_argument("--upgrade-from", action="append", default=[], metavar="GIT_REF")
    parser.add_argument("--extended", action="store_true", help="Run extra browser checks with isolated test archives")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, sync_playwright() as pw:
        scratch = Path(folder)
        if args.windows:
            browser, page = native_window(pw, scratch)
            try:
                exercise_desktop_layout(page)
                exercise(page, scratch, version=DESKTOP_VERSION)
                page.set_viewport_size({"width": 1330, "height": 845})
                exercise_concurrent_editor(page)
                exercise_search_paging(page)
                exercise_manual_families(page)
                exercise_ordered_couple(page, scratch)
            finally:
                browser.close()
        else:
            browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
            for index, ref in enumerate(args.upgrade_from):
                upgrade_scratch = scratch / f"upgrade-{index}"
                upgrade_scratch.mkdir()
                upgrade_archive(browser, upgrade_scratch, ref)
            with local_site() as local:
                page = browser.new_page(viewport={"width":1330,"height":845}, accept_downloads=True)
                page.goto(args.url or local)
                exercise(page, scratch)
                expect(page.locator(".desktop-app")).to_have_count(0)
                page.set_viewport_size({"width": 1330, "height": 845})
                exercise_concurrent_editor(page)
                exercise_search_paging(page)
                if args.extended:
                    exercise_scope_loading(page)
            if args.extended:
                extended_browser_checks(browser, scratch)
            browser.close()
