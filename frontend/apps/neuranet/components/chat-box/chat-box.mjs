/**
 * @module chat-box
 * 
 * (C) 2023 TekMonks. All rights reserved.
 * License: See enclosed LICENSE file.
 * 
 * Provides a standard chatbox component. Can take Latex'ed Markdown
 * sent out by LLMs and format it to HTML.
 */

import katex from "./3p/katex-0.16.min.mjs";
import { util } from "/framework/js/util.mjs";
import { marked } from "./3p/marked.esm.min.js";
import { router } from "/framework/js/router.mjs";
import { apimanager as apiman } from "/framework/js/apimanager.mjs";
import { monkshu_component } from "/framework/js/monkshu_component.mjs";
import { session } from "/framework/js/session.mjs";

const COMPONENT_PATH = util.getModulePathFromURL(import.meta.url), DEFAULT_MAX_ATTACH_SIZE = 4194304,
    DEFAULT_MAX_ATTACH_SIZE_ERROR = "File size is larger than allowed size";
let MUSTACHE;

async function elementConnected(host) {
    const ATTACHMENT_ALLOWED = host.getAttribute("attach")?.toLowerCase() == "true";
    const MIC_ALLOWED = host.getAttribute("mic")?.toLowerCase() == "true";
    if (ATTACHMENT_ALLOWED) chat_box.setDataByHost(host, { COMPONENT_PATH, ATTACHMENT_ALLOWED: "true" });
    if (MIC_ALLOWED) chat_box.setDataByHost(host, { COMPONENT_PATH, MIC_ALLOWED: "true" });
    const memory = chat_box.getMemoryByHost(host); memory.FILES_ATTACHED = [];
    MUSTACHE = await router.getMustache();
}

async function elementRendered(host) {
    const shadowRoot = chat_box.getShadowRootByHost(host);
    const textareaEdit = shadowRoot.querySelector("textarea#messagearea")
    textareaEdit.focus();
}

async function send(containedElement) {
    const shadowRoot = chat_box.getShadowRootByContainedElement(containedElement), host = chat_box.getHostElement(containedElement);
    const userMessageArea = shadowRoot.querySelector("textarea#messagearea"), userPrompt = userMessageArea.value.trim();
    if (userPrompt == "") return;    // empty prompt, ignore

    const disMessage = shadowRoot.querySelector("div#message"), buttonSendImg = shadowRoot.querySelector("img#send"), checkBox = shadowRoot.querySelector("input#multiline");
    disMessage.classList.add("disabled"), checkBox.setAttribute("disabled", true); buttonSendImg.src = `${COMPONENT_PATH}/img/spinner.svg`; userMessageArea.readOnly = true;
    const oldInsertion = _insertAIResponse(shadowRoot, userMessageArea, userPrompt, undefined, undefined, false);
    const onRequest = host.getAttribute("onrequest"), api_chat = host.getAttribute("chatapi");
    const requestProcessor = util.createAsyncFunction(`return await ${onRequest};`),
        request = await requestProcessor({ chatbox: this, prompt: userPrompt, files: _getMemory(containedElement).FILES_ATTACHED });
    const result = await apiman.rest(`${api_chat}`, "POST", request, true);

    const onResult = host.getAttribute("onresult"), resultProcessor = util.createAsyncFunction(`return await ${onResult};`),
        processedResult = await resultProcessor({ chatbox: this, result });
    _insertAIResponse(shadowRoot, userMessageArea, userPrompt, processedResult[processedResult.ok ? "response" : "error"], oldInsertion, true);

    if (!processedResult.ok) {  // sending more messages is now disabled as this chat is dead due to error
        buttonSendImg.onclick = ''; buttonSendImg.src = `${COMPONENT_PATH}/img/senddisabled.svg`;
    } else { // enable sending more messages
        buttonSendImg.src = `${COMPONENT_PATH}/img/send.svg`;
        disMessage.classList.remove("disabled"), checkBox.removeAttribute("disabled");
        userMessageArea.readOnly = false;
    }
}

async function startVoiceInput(containedElement) {
    console.log("STT: Triggered");

    const shadowRoot = chat_box.getShadowRootByContainedElement(containedElement);
    const textarea = shadowRoot.querySelector("textarea#messagearea");
    const micButton = shadowRoot.querySelector("img#mic");
    const disMessage = shadowRoot.querySelector("div#message");
    const host = chat_box.getHostElement(containedElement);

    const sttAPI = `${APP_CONSTANTS.API_PATH}/voiceTools`;
    console.log("STT: API endpoint →", sttAPI);

    let mediaRecorder, audioChunks = [], stream, clickTimer, recordingTimer, holdMode = false;

    const showSpinner = () => {
        textarea.readOnly = true;
        disMessage.classList.add("disabled");
        micButton.dataset.originalSrc = micButton.src;
        micButton.src = `${COMPONENT_PATH}/img/spinner.svg`;
        micButton.classList.add("rotating");
    };
    const restoreMic = () => {
        textarea.readOnly = false;
        disMessage.classList.remove("disabled");
        micButton.src = `${COMPONENT_PATH}/img/mic.svg`;
        micButton.classList.remove("rotating");
    };

    const handleRecordingStop = async () => {
        console.log("STT: Recording stopped, preparing request...");
        clearTimeout(recordingTimer);
        showSpinner();
        const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
        const audioBase64 = await _blobToBase64(audioBlob);
        stream.getTracks().forEach(t => t.stop());

        const request = {
            service: "stt",
            id: session.get(APP_CONSTANTS.USERID),
            org: session.get(APP_CONSTANTS.USERORG),
            audiofile: audioBase64
        };

        try {
            const result = await apiman.rest(sttAPI, "POST", request, true);
            console.log("STT: API raw response →", result);

            const transcript = result?.text || "";
            if (result?.result && transcript.trim()) {
                textarea.value = transcript.trim();
                textarea.focus();
                console.log("STT: Transcription →", transcript);
            } else {
                console.error("STT: API returned no valid transcription " + (result?.reason || "Unknown error"));
            }
        } catch (err) {
            console.error("STT API Error:", err);
        } finally {
            restoreMic();
        }
    };

    const startRecording = async () => {
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorder = new MediaRecorder(stream);
            audioChunks = [];
            micButton.src = `${COMPONENT_PATH}/img/mic_listening.svg`;
            mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
            mediaRecorder.onstop = handleRecordingStop;

            mediaRecorder.start();
            console.log(`STT: Recording started (${holdMode ? "hold" : "click"} mode)...`);

            if (!holdMode) {
                // Auto-stop after 10 seconds for click mode
                recordingTimer = setTimeout(() => {
                    if (mediaRecorder && mediaRecorder.state === "recording") {
                        console.log("STT: Auto-stopping after 10 seconds.");
                        mediaRecorder.stop();
                    }
                }, 10000);
            }
        } catch (err) {
            console.error("Voice input error:", err);
            alert("Microphone access failed");
        }
    };

    micButton.onmousedown = () => {
        holdMode = true;
        clearTimeout(clickTimer);
        startRecording();
    };

    micButton.onmouseup = micButton.ontouchend = () => {
        if (holdMode && mediaRecorder && mediaRecorder.state === "recording") {
            mediaRecorder.stop();
            console.log("STT: Recording stopped by user (hold mode).");
        }
    };

    micButton.onclick = () => {
        if (!holdMode) {
            startRecording();
        }
        // Reset hold mode after click to allow next click or hold
        holdMode = false;
    };
}


async function playTTS(containedElement) {
    console.log("TTS: Triggered");
    const shadowRoot = chat_box.getShadowRootByContainedElement(containedElement);
    const aiResponseEl = containedElement.closest("span#aicontentholder")?.querySelector("span#airesponse");
    const speakerButton = shadowRoot.querySelector("img#speaker_tts");

    if (!aiResponseEl) {
        console.error("TTS: AI response element not found");
        return;
    }

    const text = aiResponseEl.innerText.trim();
    if (!text) {
        console.warn("TTS: No text available to synthesize");
        return;
    }

    const host = chat_box.getHostElement(containedElement);
    const ttsAPI = `${APP_CONSTANTS.API_PATH}/voiceTools`;
    console.log("TTS: API endpoint →", ttsAPI);

    const showSpinner = () => {
        if (!speakerButton) return;
        speakerButton.dataset.originalSrc = speakerButton.src;
        speakerButton.src = `${COMPONENT_PATH}/img/spinner.svg`;
        speakerButton.classList.add("rotating");
    };

    const restoreSpeaker = () => {
        if (!speakerButton) return;
        speakerButton.src = `${COMPONENT_PATH}/img/speaker.svg`;
        speakerButton.classList.remove("rotating");
    };

    try {
        showSpinner();

        const result = await apiman.rest(ttsAPI, "POST", {
            service: "tts",
            id: session.get(APP_CONSTANTS.USERID),
            org: session.get(APP_CONSTANTS.USERORG),
            text
        }, true);
        console.log("TTS: API raw response →", result);

        if (!result?.result) {
            console.error("TTS: API returned failure", result);
            return;
        }

        let audioBase64 = result.audiofile;
        if (!audioBase64 && result.response?.audiofile) {
            audioBase64 = result.response.audiofile;
        }

        const onResult = host.getAttribute("onresult");
        if (onResult) {
            const resultProcessor = util.createAsyncFunction(`return await ${onResult};`);
            const processedResult = await resultProcessor({ chatbox: this, result });
            if (processedResult?.ok && processedResult.response?.audiofile) {
                audioBase64 = processedResult.response.audiofile;
            }
        }

        if (audioBase64) {
            const audioSrc = `data:audio/mp3;base64,${audioBase64}`;
            const audio = new Audio(audioSrc);
            audio.play()
                .then(() => console.log("TTS: Playing audio..."))
                .catch(err => console.error("TTS: Playback error", err));
        } else {
            console.error("TTS: No audiofile found in API response");
        }
    } catch (err) {
        console.error("TTS Error:", err);
    } finally {
        restoreSpeaker(); // Restore button after request finishes
    }
}

function _blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

async function attach(containedElement) {
    const memory = _getMemory(containedElement), host = chat_box.getHostElement(containedElement);
    const maxattachments = host.getAttribute("maxattachments"), accepts = host.getAttribute("attachaccepts") || "*/*";
    if (maxattachments && (memory.FILES_ATTACHED.length >= parseInt(maxattachments))) {
        alert(host.getAttribute("maxattachmentserror")||DEFAULT_MAX_ATTACHMENTS_ERROR);
        return;
    }

    const {name, data} = await util.uploadAFile(accepts, "binary", 
        host.getAttribute("maxattachsize")||DEFAULT_MAX_ATTACH_SIZE, host.getAttribute("maxattachsizeerror")||DEFAULT_MAX_ATTACH_SIZE_ERROR);
    const bytes64 = await util.bufferToBase64(data), fileid = name.replaceAll(/[.\s]/g,"_")+"_"+Date.now();;
    const fileObject = {filename: name, bytes64, fileid}; 
    memory.FILES_ATTACHED.push(fileObject);

    const shadowRoot = chat_box.getShadowRootByContainedElement(containedElement);
    const insertionHTML = shadowRoot.querySelector("template#fileattachment_insertion_template").innerHTML.trim();   // clone
    const renderedHTML = MUSTACHE.render(insertionHTML, fileObject);
    const tempNode = document.createElement("template"); tempNode.innerHTML = renderedHTML;
    const newNode = tempNode.content.cloneNode(true);
    const insertionNode = shadowRoot.querySelector("span#attachedfiles");
    insertionNode.appendChild(newNode);
}

async function detach(containedElement, fileid) {
    const memory = _getMemory(containedElement);
    memory.FILES_ATTACHED = memory.FILES_ATTACHED.filter(fileobject => fileobject.fileid != fileid);
    const shadowRoot = chat_box.getShadowRootByContainedElement(containedElement);
    const insertionNode = shadowRoot.querySelector("span#attachedfiles");
    const nodeToDelete = insertionNode.querySelector(`span#${fileid}`);
    if (nodeToDelete) insertionNode.removeChild(nodeToDelete);
}

function getCollapsibleSection(hostid, title, content) {
    const shadowRoot = chat_box.getShadowRootByHostId(hostid);
    const insertionTemplate = shadowRoot.querySelector("template#collapsible_content_template").innerHTML;
    const rendered = MUSTACHE.render(insertionTemplate, { title, content });
    return rendered;
}

function _detachAllFiles(shadowRoot, clearAttachedFileMemory) {
    const containedElement = shadowRoot.querySelector("div#body");
    if (clearAttachedFileMemory) {const memory = _getMemory(containedElement); memory.FILES_ATTACHED = [];}
    const insertionNode = shadowRoot.querySelector("span#attachedfiles");
    while (insertionNode.firstChild) insertionNode.removeChild(insertionNode.firstChild);
}

function _insertAIResponse(shadowRoot, userMessageArea, userPrompt, aiResponse, oldInsertion, clearAttachedFileMemory) {
    const insertionTemplate = shadowRoot.querySelector("template#chatresponse_insertion_template").content.cloneNode(true);   // insert current prompt and reply
    const insertion = oldInsertion||insertionTemplate.querySelector("div#insertiondiv");
    insertion.querySelector("span#userprompt").innerHTML = userPrompt;
    const elementAIResponse = insertion.querySelector("span#airesponse");
    if (aiResponse) {
        const htmlContent = _latexedMarkdownToHTML(aiResponse);
        elementAIResponse.innerHTML = htmlContent + insertionTemplate.querySelector("span#controls").outerHTML;
        elementAIResponse.dataset.content = `<!doctype html>\n${htmlContent}\n</html>`;
        elementAIResponse.dataset.content_mime = "text/html";
    }
    shadowRoot.querySelector("div#chatmainarea").appendChild(insertion);
    const chatScroller = shadowRoot.querySelector("div#chatscroller");
    chatScroller.scrollTop = chatScroller.scrollHeight;

    shadowRoot.querySelector("div#start").classList.replace("visible", "hidden"); // hide the startup logo and messages
    chatScroller.classList.replace("hidden", "visible");  // show chats
    userMessageArea.value = ""; // clear text area for the next prompt
    _detachAllFiles(shadowRoot, clearAttachedFileMemory);  // clear file attachments

    return insertion;
}

function _latexedMarkdownToHTML(text) {
    try {
        const latexBoundariedText = text.replace(/\\\[([\s\S]*?)\\\]/g, '<div class=\"maths\">$1</div>');
        let html = marked.parse(latexBoundariedText);
        const regex = /<div class=\"maths\">([\s\S]*?)<\/div>/g;
        let match; while ((match = regex.exec(html)) !== null) {
            const mathMLText = katex.renderToString(match[1].trim(), {displayMode: true, output: "mathml", throwOnError: false, strict: false});
            html = html.replace(match[0], mathMLText);
        }
        return html;
    } catch (err) {
        LOG.error(`Markdown conversion error: ${err}, returning original text`);
        return text;
    }
}

const _getMemory = containedElement => chat_box.getMemoryByContainedElement(containedElement);
 
export const chat_box = {trueWebComponentMode: true, elementConnected, elementRendered, send, attach, detach, getCollapsibleSection, startVoiceInput, playTTS}
monkshu_component.register("chat-box", `${COMPONENT_PATH}/chat-box.html`, chat_box);
