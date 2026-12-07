"""Exercise the shipped website or the packaged WebView2 window on synthetic records."""
import argparse
import contextlib
import functools
import io
import shutil
import tarfile
import http.server
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import tomllib
import urllib.request

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with (ROOT / "Cargo.toml").open("rb") as manifest:
    VERSION = tomllib.load(manifest)["workspace"]["package"]["version"]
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
    version_info = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
         "$v = (Get-Item -LiteralPath 'dist/downloads/Family-Reunion.exe').VersionInfo; "
         "$v.FileVersion; $v.ProductVersion"], cwd=ROOT, text=True).splitlines()
    assert version_info == [VERSION, VERSION], version_info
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
    browser = pw.chromium.connect_over_cdp(endpoint)
    ctx = browser.contexts[0]
    page = ctx.pages[0] if ctx.pages else ctx.wait_for_event("page")
    return browser, page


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


def exercise(page, scratch):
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

    expect(page.locator("#folder-page")).to_be_visible()
    expect(page.locator("#app-version")).to_have_text("Version " + VERSION)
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
        if with_group:
            dialog.get_by_label("Visit family").check()
        dialog.get_by_role("button",name="Create folder",exact=True).click()
        expect(dialog).not_to_be_visible()
        return next(f for f in archive_call(page,"list_reunions") if f["name"] == name)
    keep = new_folder("Keep this reunion", True)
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--windows", action="store_true")
    parser.add_argument("--url")
    parser.add_argument("--upgrade-from", metavar="GIT_REF")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, sync_playwright() as pw:
        scratch = Path(folder)
        if args.windows:
            browser, page = native_window(pw, scratch)
            try:
                exercise(page, scratch)
            finally:
                browser.close()
        else:
            browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
            if args.upgrade_from:
                upgrade_archive(browser, scratch, args.upgrade_from)
            with local_site() as local:
                page = browser.new_page(viewport={"width":1330,"height":845}, accept_downloads=True)
                page.goto(args.url or local)
                exercise(page, scratch)
            browser.close()
