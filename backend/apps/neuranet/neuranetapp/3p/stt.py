import sys, json, base64, tempfile, os, whisper, traceback

# Load Whisper model once at startup
model = whisper.load_model("small")

print(json.dumps({"ready": True}))
sys.stdout.flush()
while True:
    try:
        line = sys.stdin.readline()
        if not line:
            break

        data = json.loads(line.strip())

        audio_b64 = data.get("audiofile")

        if not audio_b64:
            print(json.dumps({"result": False, "reason": "Missing audiofile"}))
            sys.stdout.flush()
            continue

        # Decode audio
        try:
            audio_bytes = base64.b64decode(audio_b64)
            temp_path = os.path.join(tempfile.gettempdir(), "upload.webm")
            with open(temp_path, "wb") as f:
                f.write(audio_bytes)
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            print(json.dumps({"result": False, "reason": "Invalid audiofile"}))
            sys.stdout.flush()
            continue

        # Transcribe
        try:
            result = model.transcribe(temp_path)

        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            print(json.dumps({"result": False, "reason": str(e)}))
            sys.stdout.flush()
            continue
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

        print(json.dumps({
            "result": True,
            "language": result.get("language", "unknown"),
            "text": result.get("text", "")
        }))
        sys.stdout.flush()

    except Exception as e:
        print(json.dumps({"result": False, "reason": str(e)}))
        sys.stdout.flush()
