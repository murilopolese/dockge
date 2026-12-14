<template>
    <div class="auth-wrap">
        <div class="auth-card slop-card slop-border-l-purple">
            <h1 class="auth-title">
                <span class="brand-dot">✨</span>
                <span class="slop-text-gradient">Welcome to</span>
                <span class="slop-serif-emphasis slop-text-gradient-hot">Dockge</span>
            </h1>
            <p class="auth-sub slop-muted">Create the admin account to finish the first-time setup</p>

            <form @submit.prevent="submit">
                <div class="form-field">
                    <label class="form-label" for="username">Username</label>
                    <input id="username" v-model="username" type="text" class="input" required />
                </div>

                <div class="form-field">
                    <label class="form-label" for="password">Password</label>
                    <input id="password" v-model="password" type="password" class="input" required />
                    <div class="faint" style="font-size: 12px; margin-top: 4px;">
                        At least 6 characters with alphabetic and numeric characters.
                    </div>
                </div>

                <div class="form-field">
                    <label class="form-label" for="repeat">Repeat password</label>
                    <input id="repeat" v-model="repeat" type="password" class="input" required />
                </div>

                <button type="submit" class="btn btn-primary" style="width: 100%;" :disabled="processing">
                    ✨ {{ processing ? "Creating..." : "Create account" }} →
                </button>

                <div v-if="errorMsg" class="form-error">{{ errorMsg }}</div>
            </form>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { emit, store, type Res } from "../store";

const router = useRouter();

const username = ref("");
const password = ref("");
const repeat = ref("");
const errorMsg = ref("");
const processing = ref(false);

function submit() {
    errorMsg.value = "";

    if (!username.value || !password.value) {
        errorMsg.value = "Please fill in all fields.";
        return;
    }

    if (password.value !== repeat.value) {
        errorMsg.value = "Passwords do not match.";
        return;
    }

    processing.value = true;
    emit("setup", username.value, password.value, (res : Res) => {
        processing.value = false;
        if (res.ok) {
            store.needSetup = false;
            router.push("/login");
        } else {
            errorMsg.value = res.msg || "Setup failed";
        }
    });
}
</script>
