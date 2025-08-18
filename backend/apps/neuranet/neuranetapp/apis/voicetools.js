const path = require("path");
const fs = require("fs");
const { execFile, spawn } = require("child_process");

const NEURANET_CONSTANTS = LOGINAPP_CONSTANTS.ENV.NEURANETAPP_CONSTANTS;

const SHELL_WRAPPER = path.join(NEURANET_CONSTANTS.THIRDPARTYDIR, "python.sh");
const STT_SCRIPT = `${NEURANET_CONSTANTS.THIRDPARTYDIR}/stt.py`;
const TTS_SCRIPT = `${NEURANET_CONSTANTS.THIRDPARTYDIR}/tts.py`;

exports.REASONS = {
    VALIDATION: "Validation failed",
    EXECUTION: "Execution failed"
};

let sttProcess = null;
let sttCallback = null;

// Start persistent STT worker once
function initSTTWorker() {
    sttProcess = spawn(SHELL_WRAPPER, [STT_SCRIPT], { stdio: ["pipe", "pipe", "pipe"] });

    sttProcess.stdout.on("data", (data) => {
        const msg = data.toString().trim();
        if (!msg) return;

        try {
            const parsed = JSON.parse(msg);
            if (parsed.ready) {
                LOG.info("STT worker is ready");
            } else if (sttCallback) {
                sttCallback(parsed);
                sttCallback = null;
            }
        } catch (err) {
            LOG.error("Invalid JSON from STT worker:", msg);
        }
    });

    sttProcess.stderr.on("data", (err) => {
        LOG.error("STT worker error:", err.toString());
    });

    sttProcess.on("exit", (code) => {
        LOG.error(`STT worker exited with code ${code}`);
        sttProcess = null; // allow restart
    });
}

function runSTT(payload) {
    return new Promise((resolve) => {
        if (!sttProcess) initSTTWorker();
        sttCallback = resolve;
        sttProcess.stdin.write(JSON.stringify(payload) + "\n");
    });
}

exports.doService = async (jsonReq) => {
    if (!validateRequest(jsonReq)) {
        LOG.error(`Voice service validation failed. Incoming request was: ${JSON.stringify(jsonReq)}`);
        return { result: false, reason: exports.REASONS.VALIDATION };
    }

    LOG.info(`Voice Service Request: ${JSON.stringify(jsonReq)}`);

    try {
        let result;
        if (jsonReq.service === "stt") {
            // Persistent worker call
            result = await runSTT({ audiofile: jsonReq.audiofile });
            LOG.info(`Voice Service Python Result: ${JSON.stringify(result)}`);
            return result;
        } else if (jsonReq.service === "tts") {
            result = await runPythonViaShell(TTS_SCRIPT, { text: jsonReq.text });
            LOG.info(`Voice Service Python Result: ${JSON.stringify(result)}`);
            return result;
        } else {
            return { result: false, reason: "Unknown service type" };
        }
    } catch (err) {
        LOG.error(`Voice service execution error: ${err}`);
        return { result: false, reason: exports.REASONS.EXECUTION };
    }
};

const validateRequest = (jsonReq) => {
    if (!jsonReq || !jsonReq.service) return false;
    if (jsonReq.service === "stt" && !jsonReq.audiofile) return false;
    if (jsonReq.service === "tts" && !jsonReq.text) return false;
    return true;
};

function runPythonViaShell(pythonScript, payload) {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(SHELL_WRAPPER)) {
            return reject(`Missing python.sh at ${SHELL_WRAPPER}`);
        }

        let args;

        
        args = [pythonScript, JSON.stringify(payload)];

        execFile(SHELL_WRAPPER, args, { encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) {
                LOG.error(`Shell execution failed: ${stderr}`);
                return reject(stderr || err.message);
            }
            try {
                const parsed = JSON.parse(stdout.trim());
                resolve(parsed);
            } catch (e) {
                reject(`Failed to parse Python output: ${stdout}`);
            }
        });
    });
}
