default:
  @just --list

compile-schemas:
  glib-compile-schemas schemas

test: compile-schemas
  dbus-run-session -- gnome-shell --devkit
