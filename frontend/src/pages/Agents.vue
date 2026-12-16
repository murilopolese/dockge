<template>
    <div>
        <div class="slop-row slop-mb-2">
            <span class="slop-status">
                <span class="slop-dot" :class="store.connected ? 'slop-dot-green' : 'slop-dot-red'"></span>
                {{ store.connected ? "Connected" : "Reconnecting..." }}
            </span>
        </div>

        <h1 class="page-title">
            <span class="slop-text-gradient">Agents</span>
        </h1>

        <!-- Add agent -->
        <div class="panel add-panel">
            <div class="section-title">Add agent</div>
            <div class="muted" style="font-size: 13px; margin-bottom: 14px;">
                Connect another Dockge instance. It must run Dockge 1.4.0 or newer.
            </div>
            <form @submit.prevent="addAgent">
                <div class="form-grid">
                    <div class="form-field">
                        <label class="form-label" for="agentUrl">Dockge URL</label>
                        <input id="agentUrl" v-model="form.url" type="url" class="input mono" required placeholder="http://192.168.1.10:5001" />
                    </div>
                    <div class="form-field">
                        <label class="form-label" for="agentName">Friendly name</label>
                        <input id="agentName" v-model="form.name" type="text" class="input" placeholder="My second server" />
                    </div>
                    <div class="form-field">
                        <label class="form-label" for="agentUsername">Username</label>
                        <input id="agentUsername" v-model="form.username" type="text" class="input" required autocomplete="off" />
                    </div>
                    <div class="form-field">
                        <label class="form-label" for="agentPassword">Password</label>
                        <input id="agentPassword" v-model="form.password" type="password" class="input" required autocomplete="new-password" />
                    </div>
                </div>
                <div class="add-actions">
                    <button type="submit" class="btn btn-primary" :disabled="connecting">
                        {{ connecting ? "Connecting..." : "Connect" }}
                    </button>
                    <span v-if="addError" class="form-error">{{ addError }}</span>
                </div>
            </form>
        </div>

        <!-- Agent list -->
        <div class="agents-list">
            <!-- Local instance -->
            <div class="panel agent-row">
                <div class="agent-row-main">
                    <span class="slop-dot" :class="store.connected ? 'slop-dot-green' : 'slop-dot-red'"></span>
                    <div class="agent-row-info">
                        <div class="agent-row-name">{{ store.agentList[""]?.name || "This instance" }}</div>
                        <div class="agent-row-sub faint mono">{{ localEndpoint }}</div>
                    </div>
                    <span class="pill pill-inactive">current</span>
                    <span style="flex: 1;"></span>
                    <button class="btn btn-small" @click="startEditSelf">Edit name</button>
                </div>

                <!-- Edit name (local instance) -->
                <div v-if="editingSelf" class="agent-inline-form">
                    <input
                        v-model="editSelfName"
                        type="text"
                        class="input"
                        placeholder="New friendly name"
                        @keyup.enter="saveEditSelf"
                    />
                    <button class="btn btn-primary btn-small" :disabled="savingSelf" @click="saveEditSelf">
                        {{ savingSelf ? "Saving..." : "Save" }}
                    </button>
                    <button class="btn btn-small" @click="editingSelf = false">Cancel</button>
                </div>
            </div>

            <div
                v-for="(agent, endpoint) in remoteAgents"
                :key="endpoint"
                class="panel agent-row"
            >
                <div class="agent-row-main">
                    <span class="slop-dot" :class="statusDotClass(endpoint)"></span>
                    <div class="agent-row-info">
                        <div class="agent-row-name">{{ agent.name || endpoint }}</div>
                        <div class="agent-row-sub faint mono">{{ endpoint }}</div>
                    </div>
                    <span class="slop-badge" :class="statusBadgeClass(endpoint)">{{ statusText(endpoint) }}</span>
                    <span style="flex: 1;"></span>
                    <button class="btn btn-small" @click="startEdit(endpoint)">Edit name</button>
                    <button class="btn btn-danger btn-small" @click="startRemove(endpoint)">Remove</button>
                </div>

                <!-- Edit name -->
                <div v-if="editingEndpoint === endpoint" class="agent-inline-form">
                    <input
                        v-model="editName"
                        type="text"
                        class="input"
                        placeholder="New friendly name"
                        @keyup.enter="saveEdit"
                    />
                    <button class="btn btn-primary btn-small" :disabled="savingEdit" @click="saveEdit">
                        {{ savingEdit ? "Saving..." : "Save" }}
                    </button>
                    <button class="btn btn-small" @click="editingEndpoint = null">Cancel</button>
                </div>

                <!-- Remove confirmation -->
                <div v-if="removingEndpoint === endpoint" class="agent-inline-form slop-alert slop-alert-warning slop-border-l-amber">
                    <div>
                        Remove <span class="mono">{{ endpoint }}</span> and stop managing its stacks?
                    </div>
                    <div class="inline-form-actions">
                        <button class="btn btn-danger btn-small" :disabled="removing" @click="confirmRemove">
                            {{ removing ? "Removing..." : "Remove" }}
                        </button>
                        <button class="btn btn-small" @click="removingEndpoint = null">Cancel</button>
                    </div>
                </div>
            </div>

            <div v-if="Object.keys(remoteAgents).length === 0" class="card empty-state">
                <div class="big">🕸</div>
                <strong>No agents yet.</strong>
                <span class="faint">Add a Dockge instance above to manage its stacks from here.</span>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import {
    emit,
    store,
    toastRes,
    type Res,
} from "../store";

interface AgentEntry {
    url : string;
    name : string;
    updatedName? : string;
}

const form = ref({
    url: "http://",
    username: "",
    password: "",
    name: "",
});
const connecting = ref(false);
const addError = ref("");

const editingEndpoint = ref<string | null>(null);
const editName = ref("");
const savingEdit = ref(false);

const editingSelf = ref(false);
const editSelfName = ref("");
const savingSelf = ref(false);

const removingEndpoint = ref<string | null>(null);
const removing = ref(false);

const remoteAgents = computed(() : Record<string, AgentEntry> => {
    const result : Record<string, AgentEntry> = {};
    for (const endpoint in store.agentList) {
        if (endpoint) {
            result[endpoint] = store.agentList[endpoint] as AgentEntry;
        }
    }
    return result;
});

const localEndpoint = computed(() : string => {
    const host = location.hostname;
    return host ? host + ":5001" : "";
});

function statusDotClass(endpoint : string) : string {
    const status = store.agentStatusList[endpoint];
    if (status === "online") {
        return "slop-dot-green";
    }
    return "slop-dot-red";
}

function statusBadgeClass(endpoint : string) : string {
    return store.agentStatusList[endpoint] === "online" ? "slop-badge-emerald" : "slop-badge-pink";
}

function statusText(endpoint : string) : string {
    return store.agentStatusList[endpoint] || "offline";
}

function addAgent() {
    if (connecting.value) {
        return;
    }
    addError.value = "";
    connecting.value = true;

    emit("addAgent", {
        url: form.value.url,
        username: form.value.username,
        password: form.value.password,
        name: form.value.name,
    }, (res : Res) => {
        connecting.value = false;
        toastRes(res, "Agent added");
        if (res.ok) {
            form.value = {
                url: "http://",
                username: "",
                password: "",
                name: "",
            };
        } else {
            addError.value = prettyMsg(res.msg) || "Failed to add agent";
        }
    });
}

function startEdit(endpoint : string) {
    editingEndpoint.value = endpoint;
    editingSelf.value = false;
    removingEndpoint.value = null;
    editName.value = store.agentList[endpoint]?.name || "";
}

function saveEdit() {
    const endpoint = editingEndpoint.value;
    const url = endpoint ? store.agentList[endpoint]?.url : "";
    if (!endpoint || !url || savingEdit.value) {
        return;
    }
    savingEdit.value = true;

    emit("updateAgent", url, editName.value.trim(), (res : Res) => {
        savingEdit.value = false;
        toastRes(res, "Agent updated");
        if (res.ok) {
            editingEndpoint.value = null;
        }
    });
}

function startEditSelf() {
    editingSelf.value = true;
    editingEndpoint.value = null;
    removingEndpoint.value = null;
    editSelfName.value = store.agentList[""]?.name || "";
}

function saveEditSelf() {
    if (savingSelf.value) {
        return;
    }
    savingSelf.value = true;

    emit("updateSelfAgent", editSelfName.value.trim(), (res : Res) => {
        savingSelf.value = false;
        toastRes(res, "Instance updated");
        if (res.ok) {
            editingSelf.value = false;
        }
    });
}

function startRemove(endpoint : string) {
    removingEndpoint.value = endpoint;
    editingEndpoint.value = null;
    editingSelf.value = false;
}

function confirmRemove() {
    const endpoint = removingEndpoint.value;
    const url = endpoint ? store.agentList[endpoint]?.url : "";
    if (!endpoint || !url || removing.value) {
        return;
    }
    removing.value = true;

    emit("removeAgent", url, (res : Res) => {
        removing.value = false;
        toastRes(res, "Agent removed");
        if (res.ok) {
            removingEndpoint.value = null;
            delete store.allAgentStackList[endpoint];
            delete store.agentStatusList[endpoint];
        }
    });
}

function prettyMsg(msg : string | undefined) : string {
    if (!msg) {
        return "";
    }
    const words = msg.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[_\s]+/).filter(Boolean);
    if (words.length === 0) {
        return msg;
    }
    return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
</script>

<style scoped>
.page-title {
    margin: 0 0 6px;
    font-size: 34px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.15;
}

.add-panel {
    margin-bottom: 22px;
}

.form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 12px 16px;
}

.add-actions {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
}

.agents-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.agent-row {
    padding: 14px 16px;
}

.agent-row-main {
    display: flex;
    align-items: center;
    gap: 12px;
}

.agent-row-info {
    min-width: 0;
}

.agent-row-name {
    font-weight: 700;
    font-size: 15px;
}

.agent-row-sub {
    font-size: 12px;
    margin-top: 1px;
}

.agent-inline-form {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
}

.agent-inline-form .input {
    max-width: 320px;
}

.inline-form-actions {
    display: flex;
    gap: 8px;
}

.empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 28px;
    text-align: center;
}

.empty-state .big {
    font-size: 34px;
}
</style>
