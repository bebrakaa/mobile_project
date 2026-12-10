"""Drive the installed Android app through a real report on the isolated API."""

import binascii
import json
import re
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path
from urllib.request import Request, urlopen

PACKAGE = "ru.bebrakaa.roadmonitor"
OUTPUT = Path("acceptance-output")
ADDRESS = "Road Test Avenue 12"
RESIDENT = "resident@example.test"
RESIDENT_PASSWORD = "RoadTestResident2026"
INSPECTOR = "inspector@example.test"
INSPECTOR_PASSWORD = "RoadTestInspector2026"
CONTRACTOR = "contractor@example.test"
CONTRACTOR_PASSWORD = "RoadTestContractor2026"
SCREEN_HEIGHT = 2160


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, check=True, timeout=30).stdout


def screenshot(name):
    (OUTPUT / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p"))


def ui():
    adb("shell", "uiautomator", "dump", "--compressed", "/sdcard/window.xml")
    raw = adb("exec-out", "cat", "/sdcard/window.xml")
    return list(ET.fromstring(raw).iter("node"))


def matches(node, label, pattern, field):
    if field and "EditText" not in node.get("class", ""):
        return False
    values = [node.get("text", ""), node.get("content-desc", "")]
    return any(re.search(label, value) if pattern else value == label for value in values)


def bounds(node):
    return tuple(map(int, re.findall(r"\d+", node.get("bounds", ""))))


def center(node):
    x1, y1, x2, y2 = bounds(node)
    return (x1 + x2) // 2, (y1 + y2) // 2


def swipe(up=True):
    # Leave the map WebView outside the gesture so the form, not the map, scrolls.
    start, end = (round(SCREEN_HEIGHT * .79), round(SCREEN_HEIGHT * .32))
    if not up:
        start, end = end, start
    adb("shell", "input", "swipe", "28", str(start), "28", str(end), "420")
    time.sleep(.4)


def find(label, *, pattern=False, field=False, clickable=False, above=None, scroll=0, timeout=30):
    deadline = time.monotonic() + timeout
    swipes = 0
    while time.monotonic() < deadline:
        nodes = ui()
        for node in nodes:
            if not matches(node, label, pattern, field) or node.get("enabled") == "false":
                continue
            if clickable and (node.get("clickable") != "true" or not 120 <= center(node)[1] <= SCREEN_HEIGHT - 85):
                continue
            if above is not None and bounds(node)[3] > above:
                continue
            if field and not 120 <= center(node)[1] <= SCREEN_HEIGHT - 85:
                continue
            if node.get("displayed", "true") != "false":
                return node
        if swipes < abs(scroll):
            swipe(scroll > 0)
            swipes += 1
        else:
            time.sleep(.5)
    raise AssertionError(f"Visible Android control not found: {label!r}")


def tap(label, **options):
    x, y = center(find(label, **options))
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(.4)


def enter(label, value, *, scroll=0):
    field = find(label, field=True, scroll=scroll)
    x, y = center(field)
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(.4)
    previous = field.get("text", "") if label == "Email" else ""
    if previous and previous != label:
        adb("shell", "input", "keyevent", "KEYCODE_MOVE_END", *(["KEYCODE_DEL"] * len(previous)))
    adb("shell", "input", "text", value.replace(" ", "%s"))
    state = adb("shell", "dumpsys", "input_method")
    if b"mInputShown=true" in state:
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(.3)


def back():
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(.4)


def open_app():
    adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    try:
        find("Создать аккаунт", timeout=45)
    except AssertionError:
        nodes = ui()
        if not any(matches(node, r"(?i)pixel launcher", True, False) for node in nodes):
            raise
        tap("Close app")
        adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
        find("Создать аккаунт", timeout=45)


def fixture_photo():
    """Create a synthetic image with a dark surface and a visible defect."""
    width, height = 640, 360
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            texture = (x * 17 + y * 31 + (x * y) % 17) % 24
            cavity = ((x - 300) / 105) ** 2 + ((y - 215) / 45) ** 2 < 1
            value = (36 if cavity else 87) + texture
            rows.extend((value, value, value - 4))

    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", binascii.crc32(name + data))

    photo = OUTPUT / "fixture-road.png"
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    photo.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
                      + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
    remote = "/sdcard/DCIM/Camera/RoadMonitorTest.png"
    adb("shell", "mkdir", "-p", "/sdcard/DCIM/Camera")
    adb("push", str(photo), remote)
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
        "-d", "file://" + remote)


def choose_photo():
    tap("Из галереи", scroll=3)
    tap(r"(?i)photo taken|photo on|roadmonitortest|изображение от|фото от", pattern=True)


def sign_in(email, password):
    enter("Email", email)
    enter("Пароль", password)
    tap("Войти", scroll=2)


def logout():
    profile = find("Профиль", clickable=True)
    tab_labels = {"Заявки", "Наряды", "Очередь", "Карта", "Обновления", "Аналитика", "Профиль"}
    tab_top = min(
        bounds(node)[1] for node in ui()
        if node.get("clickable") == "true" and node.get("class") == profile.get("class")
        and node.get("content-desc") in tab_labels
    )
    already_in_profile = profile.get("selected") == "true"
    if not already_in_profile:
        x, y = center(profile)
        adb("shell", "input", "tap", str(x), str(y))
        time.sleep(.4)
    # Android may report a button behind the fixed tabs while the profile is scrolling.
    tap("Выйти", clickable=True, above=tab_top, scroll=-7 if already_in_profile else 7)
    find("Войти", scroll=2)


def verify_layouts():
    global SCREEN_HEIGHT
    for width, height in [(720, 1600), (1080, 2160), (1280, 2400)]:
        SCREEN_HEIGHT = height
        adb("shell", "wm", "size", f"{width}x{height}")
        time.sleep(1)
        find("Очередь заявок")
        find("Профиль")
        find("Назначены мне")
        screenshot(f"15-layout-{width}x{height}")


def register_visitor(email, password):
    registration = Request("http://127.0.0.1:4000/api/auth/register", json.dumps({
        "name": "Road Test Visitor", "email": email, "password": password, "profile": "road-user",
        "consentVersion": "2026-12-08",
    }).encode(), {"Content-Type": "application/json"})
    with urlopen(registration, timeout=10) as response:
        assert response.status == 201


def verify_compact_roles():
    global SCREEN_HEIGHT
    visitor = "road-user@example.test"
    visitor_password = "RoadTestVisitor2026"
    register_visitor(visitor, visitor_password)

    logout()
    previous_scale = adb("shell", "settings", "get", "system", "font_scale").decode().strip()
    try:
        SCREEN_HEIGHT = 1600
        adb("shell", "wm", "size", "720x1600")
        adb("shell", "settings", "put", "system", "font_scale", "1.3")
        # Relaunch so the compact display and font preference are applied from the first frame.
        adb("shell", "am", "force-stop", PACKAGE)
        adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
        find("Войти", scroll=2)
        screenshot("16-compact-00-sign-in")

        for role, email, password, heading in [
            ("resident", RESIDENT, RESIDENT_PASSWORD, "Мои заявки"),
            ("road-user", visitor, visitor_password, "Публичные дефекты"),
            ("moderator", "moderator@example.test", "RoadTestModerator2026", "Очередь модерации"),
            ("inspector", INSPECTOR, INSPECTOR_PASSWORD, "Очередь заявок"),
            ("engineer", "engineer@example.test", "RoadTestEngineer2026", "Очередь заявок"),
            ("contractor", CONTRACTOR, CONTRACTOR_PASSWORD, "Мои наряды"),
            ("gis", "gis@example.test", "RoadTestGis2026", "Пространственный справочник"),
            ("analyst", "analyst@example.test", "RoadTestAnalyst2026", "Обращения и сроки"),
            ("admin", "admin@example.test", "RoadTestAdmin2026", "Очередь заявок"),
        ]:
            print(f"   Compact viewport 320 dp, font scale 130%: {role}.")
            sign_in(email, password)
            find(heading, scroll=2)
            screenshot(f"16-compact-{role}")
            if role == "resident":
                tap(r"Новая заявка", pattern=True, clickable=True, scroll=2)
                find("Что случилось?")
                screenshot("16-compact-resident-form")
                back()
            elif role == "gis":
                tap("Добавить объект", clickable=True, scroll=2)
                find("Новый геообъект")
                screenshot("16-compact-gis-editor")
                tap("Закрыть форму", clickable=True, scroll=7)
                tap("Выйти", clickable=True, scroll=7)
                find("Войти", scroll=2)
                continue
            elif role == "admin":
                tap("Профиль", clickable=True)
                tap("Аккаунты и журнал", clickable=True, scroll=4)
                find("Учётные записи", scroll=2)
                screenshot("16-compact-admin-accounts")
                tap("Создать аккаунт", clickable=True, scroll=-2)
                find("Новый аккаунт")
                screenshot("16-compact-admin-form")
                tap("Закрыть создание", clickable=True, scroll=7)
                tap("Журнал действий", clickable=True, scroll=-6)
                find("Последние действия")
                screenshot("16-compact-admin-audit")
                back()
            logout()
    except Exception:
        screenshot("16-compact-failure")
        ui()
        (OUTPUT / "16-compact-failure.xml").write_bytes(adb("exec-out", "cat", "/sdcard/window.xml"))
        raise
    finally:
        if previous_scale == "null":
            adb("shell", "settings", "delete", "system", "font_scale")
        else:
            adb("shell", "settings", "put", "system", "font_scale", previous_scale)
        adb("shell", "wm", "size", "1080x2160")
        SCREEN_HEIGHT = 2160


def verify_account_deletion():
    print("01a Delete a synthetic road-user account through Android.")
    visitor = "delete-road-user@example.test"
    visitor_password = "RoadTestVisitor2026"
    register_visitor(visitor, visitor_password)
    sign_in(visitor, visitor_password)
    tap("Профиль")
    tap("Удалить аккаунт", scroll=5)
    enter("Текущий пароль", visitor_password, scroll=2)
    tap("Удалить аккаунт и заявки", scroll=3)
    find("Войти", scroll=2)
    sign_in(visitor, visitor_password)
    find("Неверный email или пароль.", scroll=2)
    screenshot("01a-account-deleted")
    adb("shell", "am", "force-stop", PACKAGE)
    open_app()


def resident_reports():
    base = "http://127.0.0.1:4000/api"
    login = Request(f"{base}/auth/login", json.dumps({"email": RESIDENT, "password": RESIDENT_PASSWORD}).encode(),
                    {"Content-Type": "application/json"})
    with urlopen(login, timeout=10) as response:
        token = json.load(response)["token"]
    with urlopen(Request(f"{base}/reports", headers={"Authorization": f"Bearer {token}"}), timeout=10) as response:
        return json.load(response)["items"]


def run():
    print("01 Register the resident through Android.")
    fixture_photo()
    open_app()
    tap("Создать аккаунт", scroll=2)
    enter("Имя", "Road Test Resident")
    enter("Email", RESIDENT)
    enter("Пароль", RESIDENT_PASSWORD)
    find("Согласен на обработку данных", scroll=4)
    swipe()
    assert any(matches(node, "Зарегистрироваться", False, False) and node.get("enabled") == "false" for node in ui())
    tap("Согласен на обработку данных", scroll=-3)
    tap("Зарегистрироваться", scroll=2)
    find("Мои заявки")
    screenshot("01-resident")
    logout()
    verify_account_deletion()
    sign_in(RESIDENT, RESIDENT_PASSWORD)
    find("Мои заявки")

    print("02 Select a point without granting location and validate the form.")
    tap(r"Новая заявка", pattern=True)
    tap("Дорожное покрытие")
    enter("Описание", "Pothole next to the test bus stop.", scroll=2)
    enter("Адрес или ориентир", ADDRESS, scroll=2)
    tap("Определить моё местоположение", scroll=2)
    tap(r"(?i)^don.t allow$|^запретить$|^не разрешать$", pattern=True)
    tap(r"Координаты вручную", pattern=True, clickable=True, scroll=4)
    enter("Широта", "56.129000", scroll=3)
    enter("Долгота", "40.407000", scroll=2)
    tap("Отправить заявку", clickable=True, scroll=5)
    find("Приложите фото дефекта.", scroll=2)
    screenshot("02-validation")

    print("03 Lose the Android API connection, reopen the draft and retry exactly once.")
    choose_photo()
    find("Фото дефекта", scroll=1)
    adb("reverse", "--remove", "tcp:4000")
    try:
        tap("Отправить заявку", clickable=True, scroll=4)
        find("Не удалось связаться с сервером. Проверьте подключение и повторите.", scroll=2, timeout=50)
        find("Повторить отправку", clickable=True, scroll=2)
        screenshot("03a-offline-draft")
        assert not resident_reports(), "The server received a report while the Android API connection was down."
    finally:
        adb("reverse", "tcp:4000", "tcp:4000")
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")
    find("Мои заявки")
    tap(r"Новая заявка", pattern=True, clickable=True)
    find("Фото дефекта", scroll=7)
    tap("Повторить отправку", clickable=True, scroll=4)
    find(r"^Заявка № \d+$", pattern=True)
    find("На модерации")
    rows = resident_reports()
    assert len(rows) == 1 and rows[0]["address"] == ADDRESS, f"Expected one saved report, found {len(rows)}."
    find(f"Заявка № {rows[0]['id']}")
    screenshot("03-pending")
    back()
    logout()
    find(RESIDENT, field=True)

    print("04 Moderate, assign and inspect the report as distinct staff roles.")
    sign_in("moderator@example.test", "RoadTestModerator2026")
    find("Очередь модерации")
    tap(ADDRESS, pattern=True, scroll=3)
    tap("Дежурный инспектор", clickable=True, scroll=5)
    tap("Показать на публичной карте", clickable=True, scroll=4)
    tap("Принять заявку", clickable=True, scroll=4)
    find("Принята", scroll=-5)
    back()
    logout()
    sign_in(INSPECTOR, INSPECTOR_PASSWORD)
    find("Очередь заявок")
    tap(ADDRESS, pattern=True, scroll=3)
    tap("Передать заявку", scroll=5)
    tap("Инспектор 2", scroll=2)
    tap(r"(?i)^передать$", pattern=True)
    find("Инспектор · Инспектор 2", scroll=-5)
    back()
    logout()
    sign_in("inspector2@example.test", INSPECTOR_PASSWORD)
    tap("Назначены мне")
    tap(ADDRESS, pattern=True, scroll=3)
    enter("Результат осмотра", "Pothole confirmed during inspection.", scroll=4)
    enter("Площадь, м²", "0.75", scroll=3)
    choose_photo()
    find("Фото осмотра", scroll=2)
    tap("Сохранить осмотр", clickable=True, scroll=3)
    find("Осмотрена", scroll=-6)
    back()
    logout()
    sign_in("engineer@example.test", "RoadTestEngineer2026")
    tap(ADDRESS, pattern=True, scroll=3)
    enter("Задание", "Repair the damaged pavement.", scroll=3)
    tap("Дорожная служба", clickable=True, scroll=3)
    tap("Назначить работы", clickable=True, scroll=3)
    find("Назначена подрядчику", scroll=-5)
    screenshot("04a-assigned")
    back()
    logout()

    print("05 Accept the order and submit evidence as the assigned contractor.")
    sign_in(CONTRACTOR, CONTRACTOR_PASSWORD)
    find("Мои наряды")
    tap(ADDRESS, pattern=True, scroll=3)
    tap("Принять наряд", clickable=True, scroll=7)
    find("Протокол устранения", scroll=-4)
    enter("Фактический объём, м²", "0.68", scroll=6)
    enter("Комментарий к результату", "Pavement repaired.", scroll=4)
    choose_photo()
    find("Фото результата", scroll=1)
    screenshot("04b-contractor-before-submit")
    tap("Передать на приёмку", clickable=True, scroll=4)
    time.sleep(2)
    screenshot("04b-contractor-after-submit")
    ui()
    (OUTPUT / "contractor-after-submit.xml").write_bytes(adb("exec-out", "cat", "/sdcard/window.xml"))
    find("На приёмке", scroll=-7)
    back()
    logout()
    sign_in("inspector2@example.test", INSPECTOR_PASSWORD)
    tap(ADDRESS, pattern=True, scroll=3)
    find(r"Протокол.*0[.,]68", pattern=True, scroll=6)
    screenshot("04c-protocol")
    tap("Принять работы", clickable=True, scroll=5)
    tap(r"(?i)^подтвердить$", pattern=True, clickable=True)
    find("Срок работ", scroll=-5)
    screenshot("04-inspection")
    back()
    tap("Профиль")
    find("Сводка по заявкам", scroll=3)
    tap("7 дней", scroll=2)
    find("Всего: 1", scroll=2)
    screenshot("04b-statistics")
    logout()

    print("06 Confirm the map marker opens the completed report as resident.")
    sign_in(RESIDENT, RESIDENT_PASSWORD)
    tap("Карта")
    find("Карта заявок")
    find("Карта дорожных дефектов", timeout=45)
    webview = next(node for node in ui() if node.get("class") == "android.webkit.WebView")
    x, y = center(webview)
    screenshot("05-map")
    adb("shell", "input", "tap", str(x), str(y))
    find("Выполнена")
    find(ADDRESS)
    screenshot("06-completed")

    print("07 Verify both protected photos finish loading and check the status history.")
    tap(r"^После работ", pattern=True, scroll=4)
    swipe()
    find("Фотография заявки", scroll=2)
    screenshot("07-after-photo")
    tap("До работ", scroll=-3)
    find("Фотография заявки", scroll=2)
    screenshot("08-before-photo")
    tap("5", scroll=3)
    tap("Отправить оценку", scroll=3)
    find("5 из 5", scroll=-2)
    screenshot("09-rating")
    find("История заявки", scroll=3)
    find("На модерации", scroll=3)
    screenshot("10-history")
    back()
    tap("Обновления")
    find("Непрочитанных: 7")
    tap(re.escape(ADDRESS) + r".*Выполнена", pattern=True, clickable=True)
    find("Выполнена")
    back()
    find("Непрочитанных: 6")
    screenshot("11-updates")

    print("08 Add a GIS asset and confirm an existing report links to it.")
    logout()
    sign_in("gis@example.test", "RoadTestGis2026")
    tap("Добавить объект")
    tap("Дорожный объект")
    enter("Название", "Acceptance road sign")
    enter("Категория объекта", "Road sign", scroll=2)
    enter("Координаты · долгота широта", "40.407 56.129", scroll=3)
    tap("Сохранить объект", scroll=3)
    find("Объект «Acceptance road sign» сохранён.", scroll=-4)
    screenshot("12-gis-registry")
    tap("Выйти", scroll=6)
    sign_in(RESIDENT, RESIDENT_PASSWORD)
    tap(ADDRESS, pattern=True, scroll=4)
    find("Дорожный объект · Acceptance road sign", scroll=4)
    screenshot("13-gis-link")

    print("09 Open the report as an analyst and verify the summary.")
    back()
    logout()
    sign_in("analyst@example.test", "RoadTestAnalyst2026")
    find("Аналитика")
    find("Заявки · 1", scroll=3)
    find("Смета по нарядам", scroll=3)
    screenshot("14-analytics")
    logout()
    sign_in("inspector2@example.test", INSPECTOR_PASSWORD)
    verify_layouts()
    print("10 Check the primary screen for every role on a compact display with 130% font.")
    verify_compact_roles()
    print("PASS: Android lifecycle, GIS, analytics, three viewport sizes and nine compact role layouts.")


if __name__ == "__main__":
    OUTPUT.mkdir(exist_ok=True)
    try:
        run()
    except Exception:
        screenshot("failure")
        (OUTPUT / "failure.xml").write_bytes(adb("exec-out", "cat", "/sdcard/window.xml"))
        raise
