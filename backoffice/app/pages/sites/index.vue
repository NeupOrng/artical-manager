<script setup lang="ts">
import type { PlatformTenantInput, SiteCredentials } from '~/types/api'

/**
 * Every site, and creating one. Operators only (`platform.operate`); the API
 * refuses anyone else and this page shows a friendly state if it does.
 */
const { parse } = useApiError()
const { sites, status, error, refresh, create } = usePlatformSites()

const creating = ref(false)
const submitting = ref(false)
const form = reactive<PlatformTenantInput>({ name: '', domain: '', nicheLabel: '' })
const fieldErrors = reactive<{ domain?: string, form?: string }>({})

/**
 * Held in this component's state only. Never localStorage, never a store: the
 * secret exists nowhere else once the API has returned it.
 */
const issued = ref<{ siteName: string, credentials: SiteCredentials } | null>(null)

async function submit() {
  submitting.value = true
  fieldErrors.domain = fieldErrors.form = undefined
  try {
    const created = await create({ ...form })
    issued.value = { siteName: created.tenant.name, credentials: created.credentials }
    creating.value = false
    form.name = form.domain = form.nicheLabel = ''
  }
  catch (e) {
    const { code, message } = parse(e)
    if (code === 'TENANT_DOMAIN_TAKEN' || code === 'TENANT_DOMAIN_INVALID') fieldErrors.domain = message
    else fieldErrors.form = message
  }
  finally {
    submitting.value = false
  }
}

useHead({ title: 'Sites · Artical' })
</script>

<template>
  <div>
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl font-semibold">
          Sites
        </h1>
        <p class="mt-1 text-[0.8125rem] text-fg-muted">
          Every publication on this installation.
        </p>
      </div>
      <button
        type="button"
        class="rounded-md bg-primary px-3 py-2 text-[0.8125rem] font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-50"
        :disabled="!!issued"
        @click="creating = !creating"
      >
        {{ creating ? 'Cancel' : 'New site' }}
      </button>
    </header>

    <OneTimeSecretPanel
      v-if="issued"
      class="mt-6"
      :site-name="issued.siteName"
      :credentials="issued.credentials"
      @stored="issued = null"
    />

    <section v-if="creating" class="mt-6 rounded-lg border border-border bg-panel p-4">
      <form class="grid gap-4 sm:grid-cols-2" @submit.prevent="submit">
        <p v-if="fieldErrors.form" class="text-[0.8125rem] text-danger sm:col-span-2" role="alert">
          {{ fieldErrors.form }}
        </p>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Name</span>
          <input
            v-model="form.name" required maxlength="120"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
        </label>
        <label class="block">
          <span class="text-[0.8125rem] font-medium">Niche label</span>
          <input
            v-model="form.nicheLabel" required maxlength="120" placeholder="e.g. Technology"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 text-[0.8125rem] transition-colors hover:border-border-strong focus:border-accent"
          >
        </label>
        <label class="block sm:col-span-2">
          <span class="text-[0.8125rem] font-medium">Domain</span>
          <input
            v-model="form.domain" required maxlength="253" placeholder="example.com"
            class="mt-1.5 w-full rounded-md border border-border bg-bg px-3 py-2 font-mono text-xs transition-colors hover:border-border-strong focus:border-accent"
            :aria-invalid="!!fieldErrors.domain"
          >
          <span class="mt-1 block text-xs" :class="fieldErrors.domain ? 'text-danger' : 'text-fg-subtle'">
            {{ fieldErrors.domain ?? "The site's public hostname, without https://." }}
          </span>
        </label>
        <div class="sm:col-span-2">
          <button
            type="submit"
            class="rounded-md bg-primary px-3 py-2 text-[0.8125rem] font-medium text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-50"
            :disabled="submitting"
          >
            {{ submitting ? 'Creating…' : 'Create site' }}
          </button>
        </div>
      </form>
    </section>

    <div class="mt-6">
      <SkeletonTable
        v-if="status === 'pending' && !sites.length"
        :columns="[{ label: 'Site' }, { label: 'Domain' }, { label: 'Admin' }, { label: 'Authors', align: 'end' }, { label: 'Published', align: 'end' }, { label: 'Drafts', align: 'end' }]"
        :rows="3"
        status="Loading sites"
      />

      <LoadFailure v-else-if="error" what="the sites" :error="error" @retry="refresh()" />

      <div
        v-else-if="!sites.length"
        class="rounded-lg border border-dashed border-border-strong bg-panel px-6 py-12 text-center"
      >
        <p class="text-[0.8125rem] font-medium">
          No sites yet
        </p>
        <p class="mx-auto mt-1 max-w-sm text-[0.8125rem] text-fg-muted">
          Create one, then appoint its admin from the site's page.
        </p>
      </div>

      <div v-else class="overflow-x-auto rounded-lg border border-border bg-panel">
        <table class="w-full min-w-3xl border-collapse text-[0.8125rem]">
          <thead>
            <tr class="border-b border-border text-fg-muted">
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Site</th>
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Domain</th>
              <th scope="col" class="px-4 py-2.5 text-start font-medium">Admin</th>
              <th scope="col" class="px-4 py-2.5 text-end font-medium">Authors</th>
              <th scope="col" class="px-4 py-2.5 text-end font-medium">Published</th>
              <th scope="col" class="px-4 py-2.5 text-end font-medium">Drafts</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="site in sites"
              :key="site.id"
              class="border-b border-border transition-colors last:border-b-0 hover:bg-bg-subtle"
            >
              <td class="px-4 py-2.5">
                <NuxtLink
                  :to="`/sites/${site.id}`"
                  class="font-medium underline-offset-2 hover:text-accent hover:underline"
                >
                  {{ site.name }}
                </NuxtLink>
                <span class="mt-0.5 block text-xs text-fg-subtle">{{ site.nicheLabel }}</span>
              </td>
              <td class="px-4 py-2.5 font-mono text-xs text-fg-muted">
                {{ site.domain }}
              </td>
              <td class="px-4 py-2.5">
                <span v-if="site.admin">{{ site.admin.name }}</span>
                <span
                  v-else
                  class="rounded-full border border-border bg-draft-surface px-2 py-0.5 text-xs font-medium text-draft"
                >
                  No admin
                </span>
              </td>
              <td class="tnum px-4 py-2.5 text-end text-fg-muted">{{ site.authorCount }}</td>
              <td class="tnum px-4 py-2.5 text-end">{{ site.publishedCount }}</td>
              <td class="tnum px-4 py-2.5 text-end text-fg-muted">{{ site.draftCount }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
