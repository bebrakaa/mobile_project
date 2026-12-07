"""Check the permissions in an APK using the Android SDK's aapt output."""

import json
from pathlib import Path
import re
import sys


def main() -> None:
    app_config = Path(__file__).resolve().parents[2] / 'app' / 'app.json'
    blocked = set(json.loads(app_config.read_text(encoding='utf-8'))['expo']['android']['blockedPermissions'])
    dump = sys.stdin.read()
    permissions = dict(re.findall(r"^uses-permission: name='([^']+)'(?: maxSdkVersion='(\d+)')?", dump, re.M))
    required = {
        'android.permission.INTERNET',
        'android.permission.CAMERA',
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.POST_NOTIFICATIONS',
    }
    forbidden = blocked.intersection(permissions)
    missing = required.difference(permissions)
    if forbidden:
        raise SystemExit('Blocked permissions present: ' + ', '.join(sorted(forbidden)))
    if missing:
        raise SystemExit('Required permissions missing: ' + ', '.join(sorted(missing)))
    if permissions.get('android.permission.WRITE_EXTERNAL_STORAGE') != '28':
        raise SystemExit('The legacy camera storage permission must be limited to API 28.')
    print(f'APK manifest verified ({len(permissions)} declared uses-permissions).')


if __name__ == '__main__':
    main()
