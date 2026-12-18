<script setup lang="ts">
import type { KratosFlow } from '~/composables/useKratosFlow'

/**
 * Edit profile / Change password, as a dialog over the current page.
 *
 * Same Kratos settings flow as /auth/settings, same rule: THE CREDENTIAL
 * NEVER TOUCHES THIS APP. The dialog fetches a fresh flow (JSON), renders its
 * nodes with KratosForm, and the browser posts the form to Kratos natively.
 * Kratos then redirects to /auth/settings?flow=…, which shows the outcome —
 * success, a breached-password refusal, or a re-login if the session is older
 * than `privileged_session_max_age` (15 min). That page is the result screen;
 * this dialog is only the entry point.
 *
 * Native <dialog>: focus trap, Escape and the top layer come from the
 * platform rather than from code here.
 */
const props = defineProps<{ group: 'profile' | 'password' }>()
const emit = defineEmits<{ close: [] }>()

const COPY = {
  profile: {
    title: 'Edit profile',
    lead: 'How you appear to other people in this backoffice.',
    submit: 'Save profile',
    note: 'Your username is your sign-in name and your public author URL, so it can’t be changed. Email is contact information and where reset links go — not how you sign in.',
  },
  password: {
    title: 'Change password',
    lead: 'At least 12 characters. Kratos also refuses passwords seen in known breaches.',
    submit: 'Update password',
    note: 'If you signed in more than 15 minutes ago you’ll be asked to sign in again first.',
  },
} as const
const copy = computed(() => COPY[props.group])

const el = ref<HTMLDialogElement | null>(null)
const flow = ref<KratosFlow | null>(null)
const failed = ref(false)

onMounted(async () => {
  el.value?.showModal()
  try {
    // Accept: JSON makes Kratos return the flow instead of redirecting.
    flow.value = await $fetch<KratosFlow>('/.ory/self-service/settings/browser', {
      headers: { Accept: 'application/json' },
    })
  }
  catch {
    failed.value = true
  }
})

function close() {
  el.value?.close()
}
/** A click on the backdrop lands on the <dialog> element itself. */
function onClick(e: MouseEvent) {
  if (e.target === el.value) close()
}
</script>

<template>
  <dialog
    ref="el"
    class="app-dialog animate-pop m-auto w-[min(28rem,calc(100vw-2rem))] rounded-[var(--radius-xl)] border border-border-strong bg-panel-solid p-0 text-fg shadow-md max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    :aria-labelledby="`account-${group}-title`"
    @close="emit('close')"
    @click="onClick"
  >
    <div class="p-6 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div class="flex items-start justify-between gap-4">
        <div>
          <h2 :id="`account-${group}-title`" class="text-lg font-semibold">
            {{ copy.title }}
          </h2>
          <p class="mt-1 text-[0.8125rem] text-fg-muted">
            {{ copy.lead }}
          </p>
        </div>
        <button
          type="button"
          class="grid size-9 shrink-0 place-items-center rounded-full border border-border text-fg-muted transition-colors hover:border-border-strong hover:text-fg"
          aria-label="Close"
          @click="close"
        >
          <AppIcon name="close" :size="16" />
        </button>
      </div>

      <div class="mt-5">
        <KratosFormSkeleton
          v-if="!flow && !failed"
          :fields="group === 'profile' ? 3 : 1"
          :status="group === 'profile' ? 'Loading your profile…' : 'Preparing password change…'"
        />

        <div v-else-if="failed" role="alert" class="rounded-[var(--radius-md)] border border-border bg-danger-surface px-4 py-3 text-[0.8125rem]">
          <p class="font-medium text-danger">
            Couldn’t open account settings
          </p>
          <p class="mt-1 text-fg-muted">
            The sign-in service didn’t respond.
            <NuxtLink to="/auth/settings" class="text-fg underline underline-offset-2" @click="close">
              Open the account page
            </NuxtLink>
            instead.
          </p>
        </div>

        <KratosForm
          v-else-if="flow"
          :flow="flow"
          :groups="[group]"
          :submit-label="copy.submit"
          :readonly-names="['traits.username']"
        />
      </div>

      <p class="mt-4 text-xs text-fg-subtle">
        {{ copy.note }}
      </p>
    </div>
  </dialog>
</template>
