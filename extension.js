import Gio from "gi://Gio";
import St from "gi://St";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import Clutter from "gi://Clutter";

import {
  Extension,
  gettext as _,
} from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

const SPEECH_INPUT_KEYBINDING = "speech-input";
const SIGINT = 2;

const STATUS_NORMAL = "ghostwriter-normal";
const STATUS_RECORDING = "ghostwriter-recording";
const STATUS_ERROR = "ghostwriter-error";

export default class GhostwriterExtension extends Extension {
  _indicator = null;
  _icon = null;
  _settings = null;
  _process = null;
  _isRecording = false;
  _stopRequested = false;
  _buttonPressId = null;

  _notify(title, body) {
    const systemSource = MessageTray.getSystemSource();
    if (systemSource) {
      const notification = new MessageTray.Notification({
        title: title,
        body: body,
        gicon: Gio.Icon.new_for_string("audio-input-microphone-symbolic"),
        source: systemSource,
        "is-transient": true,
      });
      systemSource.addNotification(notification);
    } else {
      console.warn(
        `Ghostwriter: Could not get systemSource to display notification: ${body}`,
      );
    }
  }

  _updateStatus(status) {
    if (this._icon) {
      this._icon.remove_style_class_name(STATUS_NORMAL);
      this._icon.remove_style_class_name(STATUS_RECORDING);
      this._icon.remove_style_class_name(STATUS_ERROR);
      this._icon.add_style_class_name(status);
    }
  }

  _finishRecording(status) {
    this._process = null;
    this._stopRequested = false;
    this._isRecording = false;
    this._updateStatus(status);
  }

  _handleProcessResult(process, result) {
    try {
      const [success, , stderr] = process.communicate_utf8_finish(result);

      if (success) {
        this._finishRecording(STATUS_NORMAL);
        return;
      }

      if (!this._stopRequested) {
        const message = stderr?.trim() || _("`asr` exited with an error.");
        logError(new Error(message), this.metadata.name);
        this._notify(_("Ghostwriter Error"), message);
        this._finishRecording(STATUS_ERROR);
        return;
      }
    } catch (error) {
      const cancelled =
        error.matches &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);

      if (!cancelled && !this._stopRequested) {
        logError(error, `${this.metadata.name}: Failed to process asr output`);
        this._notify(
          _("Ghostwriter Error"),
          _("Failed to process `asr` output: ") + error.message,
        );
        this._finishRecording(STATUS_ERROR);
        return;
      }
    }

    this._finishRecording(STATUS_NORMAL);
  }

  _startRecording() {
    if (this._isRecording) {
      return;
    }

    this._isRecording = true;
    this._stopRequested = false;
    this._updateStatus(STATUS_RECORDING);

    try {
      this._process = Gio.Subprocess.new(
        ["asr"],
        Gio.SubprocessFlags.STDOUT_PIPE |
          Gio.SubprocessFlags.STDERR_PIPE |
          Gio.SubprocessFlags.SEARCH_PATH_FROM_ENVP,
      );
      this._process.communicate_utf8_async(
        null,
        null,
        this._handleProcessResult.bind(this),
      );
    } catch (error) {
      this._notify(
        _("Ghostwriter Error"),
        _("Failed to start `asr`: ") + error.message,
      );
      this._finishRecording(STATUS_ERROR);
    }
  }

  _stopRecording() {
    if (!this._isRecording) {
      return;
    }

    if (!this._process) {
      this._finishRecording(STATUS_NORMAL);
      return;
    }

    try {
      this._stopRequested = true;
      this._process.send_signal(SIGINT);
    } catch (error) {
      this._notify(
        _("Ghostwriter Error"),
        _("Failed to stop recording: ") + error.message,
      );
      this._finishRecording(STATUS_ERROR);
    }
  }

  _toggleRecording() {
    if (this._isRecording) {
      this._stopRecording();
    } else {
      this._startRecording();
    }
  }

  enable() {
    this._settings = this.getSettings();
    this._isRecording = false;

    this._indicator = new PanelMenu.Button(
      0,
      `${this.metadata.name} Indicator`,
      false,
    );
    this._icon = new St.Icon({
      icon_name: "audio-input-microphone-symbolic",
      style_class: STATUS_NORMAL,
    });
    this._indicator.add_child(this._icon);

    this._buttonPressId = this._indicator.connect(
      "button-press-event",
      (_, event) => {
        if (event.get_button() === 1) {
          this._toggleRecording();
          return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
      },
    );

    Main.wm.addKeybinding(
      SPEECH_INPUT_KEYBINDING,
      this._settings,
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT |
        Meta.KeyBindingFlags.TRIGGER_RELEASE,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      this._toggleRecording.bind(this),
    );

    Main.panel.addToStatusArea(this.uuid, this._indicator, 1, "right");
  }

  disable() {
    if (this._isRecording) {
      this._stopRecording();
    }

    Main.wm.removeKeybinding(SPEECH_INPUT_KEYBINDING);

    if (this._indicator) {
      if (this._buttonPressId) {
        this._indicator.disconnect(this._buttonPressId);
        this._buttonPressId = null;
      }
      this._indicator.destroy();
      this._indicator = null;
    }

    this._icon = null;
    this._settings = null;
    this._process = null;
    this._stopRequested = false;
    this._isRecording = false;
  }
}
