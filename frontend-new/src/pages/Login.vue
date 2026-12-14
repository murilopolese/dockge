<template>
    <div class="auth-wrap">
        <div class="auth-card slop-card slop-border-l-purple">
            <h1 class="auth-title">
                <span class="brand-dot">✨</span>
                <span class="slop-text-gradient">Dockge</span>
                <span class="slop-serif-emphasis slop-text-gradient-hot">next</span>
            </h1>
            <p class="auth-sub slop-muted">Sign in to your Dockge instance</p>

            <form @submit.prevent="submit" @keyup.enter="submit">
                <div class="form-field">
                    <label class="form-label" for="username">Username</label>
                    <input
                        id="username"
                        ref="usernameInput"
                        v-model="username"
                        type="text"
                        class="input"
                        autocomplete="username"
                        required
                    />
                </div>

                <div class="form-field">
                    <label class="form-label" for="password">Password</label>
                    <input
                        id="password"
                        v-model="password"
                        type="password"
                        class="input"
                        autocomplete="current-password"
                        required
                    />
                </div>

                <div v-if="twoFARequired" class="form-field">
                    <label class="form-label" for="totp">Two-factor token</label>
                    <input
                        id="totp"
                        v-model="totp"
                        type="text"
                        class="input"
                        autocomplete="one-time-code"
                        inputmode="numeric"
                    />
                </div>

                <div class="form-field">
                    <label class="check-label">
                        <input v-model="store.remember" type="checkbox" />
                        Remember me on this device
                    </label>
                </div>

                <button type="submit" class="btn btn-primary" style="width: 100%;" :disabled="processing">
                    ✨ {{ processing ? "Signing in..." : "Sign in" }} →
                </button>

                <div v-if="errorMsg" class="form-error">{{ errorMsg }}</div>
                <div v-if="!store.connected" class="faint" style="margin-top: 10px; font-size: 13px;">
                    Connecting to the server...
                </div>
            </form>
        </div>
    </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { login, store, type Res } from "../store";

const router = useRouter();

const username = ref("");
const password = ref("");
const totp = ref("");
const twoFARequired = ref(false);
const errorMsg = ref("");
const processing = ref(false);
const usernameInput = ref<HTMLInputElement | null>(null);

watch(() => store.remember, () => {
    localStorage.setItem("remember", store.remember ? "1" : "0");
});

// If a session is restored while sitting on the login page, move on
watch(() => store.loggedIn, (loggedIn) => {
    if (loggedIn) {
        router.push("/");
    }
});

function submit() {
    if (processing.value || !username.value || !password.value) {
        return;
    }

    processing.value = true;
    errorMsg.value = "";

    login(username.value, password.value, totp.value, (res : Res) => {
        processing.value = false;

        if (res.tokenRequired) {
            twoFARequired.value = true;
            errorMsg.value = "Enter your two-factor token.";
            return;
        }

        if (!res.ok) {
            errorMsg.value = res.msg ?
                (res.msgi18n ? prettyMsg(res.msg) : res.msg) :
                "Login failed";
            twoFARequired.value = false;
            return;
        }

        router.push("/");
    });
}

function prettyMsg(msg : string) : string {
    const words = msg.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[_\s]+/).filter(Boolean);
    if (words.length === 0) {
        return msg;
    }
    return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

onMounted(() => {
    usernameInput.value?.focus();
});
</script>

<style scoped>
.check-label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    color: var(--text-muted);
    cursor: pointer;
}

.check-label input {
    accent-color: var(--accent);
}
</style>
