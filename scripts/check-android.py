"""Test the signed release on a disposable Android device using its real accessibility UI."""
from pathlib import Path
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

package = "io.github.kay1111a.familyreunion"

def adb(*args, check=True):
    result = subprocess.run(["adb", *args], capture_output=True, text=True, timeout=30, check=check)
    return result.stdout

def screen():
    adb("shell", "uiautomator", "dump", "/sdcard/reunion-check.xml", check=False)
    xml = adb("exec-out", "cat", "/sdcard/reunion-check.xml", check=False)
    try:
        return [(node.get("text", "") + " " + node.get("content-desc", ""), node.get("bounds", ""))
                for node in ET.fromstring(xml).iter("node")]
    except ET.ParseError:
        return []

def find(label, tap=False):
    deadline = time.monotonic() + 90
    nodes = []
    while time.monotonic() < deadline:
        nodes = screen()
        for text, bounds in nodes:
            if label.casefold() not in text.casefold():
                continue
            coords = [int(value) for value in re.findall(r"-?\d+", bounds)]
            if len(coords) != 4 or coords[2] <= coords[0] or coords[3] <= coords[1]:
                continue
            if tap:
                x, y, right, bottom = coords
                adb("shell", "input", "tap", str((x + right) // 2), str((y + bottom) // 2))
            print(("Tapped " if tap else "Found ") + label, flush=True)
            return
        time.sleep(1)
    raise RuntimeError("Missing " + label + ". Visible labels: " + repr([s.strip() for s, _ in nodes if s.strip()]))

def main():
    apk = Path(sys.argv[1]).resolve()
    if not apk.is_file(): raise FileNotFoundError(apk)
    print(adb("install", "-r", str(apk)), flush=True)
    adb("shell", "svc", "wifi", "disable")
    adb("shell", "svc", "data", "disable")
    adb("shell", "am", "start", "-W", "-n", package + "/.MainActivity")
    find("Sibling reunion", tap=True)
    find("6 descendants")
    find("Whole families", tap=True)
    find("16 members")
    find("All reunions", tap=True)
    find("New folder", tap=True)
    find("Folder name")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    print("Offline Android folder directory, both tree views and creation form passed.")

if __name__ == "__main__":
    main()
