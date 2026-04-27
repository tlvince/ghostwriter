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

const SPEECH_INPUT_KEYBINDING = "speech-input";
const SIGINT = 2;

const STATUS_RECORDING = "ghostwriter-recording";
const STATUS_ERROR = "ghostwriter-error";

export default class GhostwriterExtension extends Extension {
  _indicator = null;
  _icon = null;
  _process = null;
  _stopRequested = false;
  _buttonPressId = null;

  _updateStatus(status = null) {
    if (this._icon) {
      this._icon.remove_style_class_name(STATUS_RECORDING);
      this._icon.remove_style_class_name(STATUS_ERROR);

      if (status) {
        this._icon.add_style_class_name(status);
      }
    }
  }

  _finishRecording(status = null) {
    this._process = null;
    this._stopRequested = false;
    this._updateStatus(status);
  }

  _handleProcessResult(process, result) {
    let status = null;

    try {
      const [success, , stderr] = process.communicate_utf8_finish(result);

      if (!success && !this._stopRequested) {
        const message = stderr?.trim() || _("`asr` exited with an error.");
        logError(new Error(message), this.metadata.name);
        Main.notify(_("Ghostwriter Error"), message);
        status = STATUS_ERROR;
      }
    } catch (error) {
      const cancelled =
        error.matches &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);

      if (!cancelled && !this._stopRequested) {
        logError(error, `${this.metadata.name}: Failed to process asr output`);
        Main.notify(
          _("Ghostwriter Error"),
          _("Failed to process `asr` output: ") + error.message,
        );
        status = STATUS_ERROR;
      }
    }

    this._finishRecording(status);
  }

  _startRecording() {
    if (this._process) {
      return;
    }

    this._stopRequested = false;
    this._updateStatus(STATUS_RECORDING);

    try {
      const process = Gio.Subprocess.new(
        ["asr"],
        Gio.SubprocessFlags.STDOUT_PIPE |
          Gio.SubprocessFlags.STDERR_PIPE |
          Gio.SubprocessFlags.SEARCH_PATH_FROM_ENVP,
      );
      this._process = process;
      process.communicate_utf8_async(
        null,
        null,
        this._handleProcessResult.bind(this),
      );
    } catch (error) {
      Main.notify(
        _("Ghostwriter Error"),
        _("Failed to start `asr`: ") + error.message,
      );
      this._finishRecording(STATUS_ERROR);
    }
  }

  _stopRecording() {
    if (!this._process) {
      return;
    }

    try {
      this._stopRequested = true;
      this._process.send_signal(SIGINT);
    } catch (error) {
      Main.notify(
        _("Ghostwriter Error"),
        _("Failed to stop recording: ") + error.message,
      );
      this._finishRecording(STATUS_ERROR);
    }
  }

  _toggleRecording() {
    if (this._process) {
      this._stopRecording();
    } else {
      this._startRecording();
    }
  }

  enable() {
    const settings = this.getSettings();
    this._process = null;
    this._stopRequested = false;

    this._indicator = new PanelMenu.Button(
      0,
      `${this.metadata.name} Indicator`,
      false,
    );
    this._icon = new St.Icon({
      icon_name: "audio-input-microphone-symbolic",
      style_class: "ghostwriter",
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
      settings,
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT |
        Meta.KeyBindingFlags.TRIGGER_RELEASE,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      this._toggleRecording.bind(this),
    );

    Main.panel.addToStatusArea(this.uuid, this._indicator, 1, "right");
  }

  disable() {
    if (this._process) {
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
    this._process = null;
    this._stopRequested = false;
  }
}
