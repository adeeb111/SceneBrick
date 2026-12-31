#!/bin/sh
# SceneBrick is removed (not updated): everyone signed in gets Print Screen back from it, or the key would do nothing.
# dpkg says "remove", rpm says 0.
case "$1" in remove|0) ;; *) exit 0 ;; esac
for at in /run/user/*; do
  id=${at#/run/user/}
  who=$(id -nu "$id" 2>/dev/null) || continue
  [ -S "$at/bus" ] || continue
  kind=$(timeout 5 runuser -u "$who" -- env XDG_RUNTIME_DIR="$at" systemctl --user show-environment 2>/dev/null | grep -E '^XDG_(CURRENT_DESKTOP|SESSION_TYPE)=[A-Za-z0-9:._-]*$')
  # shellcheck disable=SC2086
  timeout 15 runuser -u "$who" -- env $kind HOME="$(getent passwd "$id" | cut -d: -f6)" XDG_RUNTIME_DIR="$at" DBUS_SESSION_BUS_ADDRESS="unix:path=$at/bus" /usr/bin/scenebrick --give-back >/dev/null 2>&1
done
exit 0
