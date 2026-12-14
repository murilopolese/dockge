<template>
    <div class="terminal-box" :style="{ height: height }">
        <div v-pre ref="host" class="terminal-host"></div>
    </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
    bindTerminal,
    emitAgent,
    toastRes,
    unbindTerminal,
    type Res,
} from "../store";
import { PROGRESS_TERMINAL_ROWS, TERMINAL_COLS } from "../../../common/util-common";

const props = defineProps<{
    endpoint: string;
    terminalName: string;
    mode: "displayOnly" | "interactive";
    stackName?: string;
    serviceName?: string;
    shell?: string;
    // Emit leaveCombinedTerminal when unmounted (for log viewers)
    leaveOnUnmount?: boolean;
    height?: string;
}>();

const host = ref<HTMLDivElement | null>(null);

let terminal : Terminal | null = null;
let fitAddon : FitAddon | null = null;
let resizeObserver : ResizeObserver | null = null;

function emitResize() {
    // Guard against zero-size measurements before layout settles
    if (terminal && terminal.cols >= 2 && terminal.rows >= 2) {
        emitAgent(props.endpoint, "terminalResize", terminal.rows, terminal.cols);
    }
}

function fit(emit = true) {
    try {
        fitAddon?.fit();
        if (emit) {
            emitResize();
        }
    } catch (e) {
        // Terminal may not be attached yet
    }
}

/**
 * Re-fit and re-sync the pty size (called after an operation ack, when the
 * pty is known to exist — earlier resize emits are dropped server-side)
 */
function refit() {
    fit();
}

defineExpose({
    refit,
});

const onWindowResize = () => fit();

onMounted(() => {
    // Start at the size the backend spawns its pty with so the very first
    // bytes render at a matching width; fit() adjusts to the container after
    const initialCols = TERMINAL_COLS;
    const initialRows = props.mode === "displayOnly" ? PROGRESS_TERMINAL_ROWS : 24;

    terminal = new Terminal({
        fontSize: 14,
        fontFamily: "'JetBrains Mono', monospace",
        cursorBlink: props.mode === "interactive",
        disableStdin: props.mode === "displayOnly",
        allowProposedApi: true,
        cols: initialCols,
        rows: initialRows,
    });

    fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host.value as HTMLDivElement);

    // Register for terminalWrite streaming
    bindTerminal(props.terminalName, terminal);

    // Measure xterm first so the pty is spawned at the matching size — creating it
    // at the server default and resizing afterwards renders the prompt/early output
    // at the wrong width, which replays as garbage glyphs
    fit(false);
    emitResize();

    // Create an interactive exec session, passing the measured size
    if (props.mode === "interactive") {
        emitAgent(props.endpoint, "interactiveTerminal", props.stackName ?? "", props.serviceName ?? "", props.shell ?? "sh", terminal.rows, terminal.cols, (res : Res) => {
            if (!res.ok) {
                toastRes(res);
            } else {
                // The pty now exists — re-align in case layout settled meanwhile
                fit();
            }
        });
    }

    // Fetch the scrollback buffer
    emitAgent(props.endpoint, "terminalJoin", props.terminalName, (res : Res) => {
        if (res.ok) {
            terminal?.write(res.buffer as string);
            // Webfonts load asynchronously; re-measure once they arrive
            fit();
        } else {
            toastRes(res);
        }
    });

    if (props.mode === "interactive") {
        terminal.onData((data : string) => {
            emitAgent(props.endpoint, "terminalInput", props.terminalName, data);
        });
        terminal.focus();
    }

    // Keep xterm and the pty in sync whenever the container or window resizes,
    // including the layout settling after mount and webfont metric swaps
    document.fonts?.ready.then(() => fit()).catch(() => { });
    resizeObserver = new ResizeObserver(() => fit());
    resizeObserver.observe(host.value as HTMLDivElement);
    window.addEventListener("resize", onWindowResize);
});

onUnmounted(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    window.removeEventListener("resize", onWindowResize);
    unbindTerminal(props.terminalName);
    terminal?.dispose();
    terminal = null;

    if (props.leaveOnUnmount && props.stackName !== undefined) {
        emitAgent(props.endpoint, "leaveCombinedTerminal", props.stackName);
    }
});
</script>
