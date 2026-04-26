{
  inputs = {
    nixpkgs.url = "git+https://github.com/NixOS/nixpkgs?shallow=1&ref=nixos-unstable";
  };

  outputs =
    { nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
    in
    {
      packages.${system}.asr = pkgs.writeShellApplication {
        name = "asr";
        runtimeInputs = with pkgs; [
          coreutils
          curl
          dotool
          jq
          pipewire
        ];
        text = ''
          declare -i stop_requested=0
          rec_pid=
          ramf=$(mktemp "''${XDG_RUNTIME_DIR:-/tmp}/ghostwriter-asr.XXXXXX.wav")
          readonly ramf
          url="''${GHOSTWRITER_ASR_URL:-http://127.0.0.1:52625/v1/audio/transcriptions}"

          cleanup() {
            [[ -n $rec_pid ]] && kill -INT "$rec_pid" 2>/dev/null || true
            rm -f "$ramf"
          }

          request_stop() {
            stop_requested=1
            [[ -n $rec_pid ]] && kill -INT "$rec_pid" 2>/dev/null || true
          }

          main() {
            local str

            pw-record --rate 16000 --channels 1 --channel-map mono --format s16 "$ramf" &
            rec_pid=$!
            
            while kill -0 "$rec_pid" 2>/dev/null; do
              wait "$rec_pid" 2>/dev/null || true
            done
            rec_pid=

            if [[ ! -s "$ramf" ]]; then
              (( !stop_requested )) && echo "Error: Recording failed or was empty" >&2
              return 0
            fi

            str="$(
              curl --fail --silent --show-error \
                --connect-timeout 5 \
                --max-time 30 \
                "$url" \
                -F "file=@$ramf" |
                jq -r '(.text // empty) | sub("^\\s+"; "") | sub("\\s+$"; "")'
            )"

            # Filter out common Whisper hallucinations
            if [[ -z "$str" ]] || \
               [[ "$str" =~ ^\[.*\]$ ]] || \
               [[ "$str" =~ ^\(.*\)$ ]] || \
               [[ "$str" =~ ^\*.*\*\.?$ ]] || \
               [[ "$str" =~ ^([íEa\ ]+)+$ ]] ; then
              return 0
            fi
            
            printf 'type %s\n' "$str" | dotool 2>/dev/null
          }

          trap cleanup EXIT
          trap request_stop INT TERM
          main "$@"
        '';
      };

      devShells.${system}.default = pkgs.mkShell {
        packages = with pkgs; [
          glib
          just
        ];
      };
    };
}
