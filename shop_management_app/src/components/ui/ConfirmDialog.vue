<script setup lang="ts">
/**
 * Reusable confirmation dialog for destructive actions.
 *
 * Built on the same Dialog primitives the rest of the app uses (Dialog, DialogContent,
 * DialogHeader, DialogTitle, DialogDescription, DialogFooter) so it inherits the
 * existing overlay, Escape handling and focus behaviour rather than reimplementing
 * them. Rendered through a Teleport to <body> so it sits above the panel that opened
 * it and is never clipped by an `overflow-hidden` ancestor.
 *
 * `busy` disables both buttons while the action is in flight, so a double-click
 * cannot fire the request twice.
 */
import { computed } from 'vue'
import { AlertTriangle, Loader2 } from 'lucide-vue-next'
import Dialog from './Dialog.vue'
import DialogContent from './DialogContent.vue'
import DialogDescription from './DialogDescription.vue'
import DialogFooter from './DialogFooter.vue'
import DialogHeader from './DialogHeader.vue'
import DialogTitle from './DialogTitle.vue'
import Button from './Button.vue'

interface Props {
  open: boolean
  title?: string
  /** Body copy. Defaults to a generic warning when omitted. */
  message?: string
  /** Name of the subject, rendered emphasised inside the message. */
  subject?: string
  confirmLabel?: string
  cancelLabel?: string
  /** True while the confirmed action is running. */
  busy?: boolean
  /** `destructive` (default) or `default`. */
  variant?: 'destructive' | 'default'
}

const props = withDefaults(defineProps<Props>(), {
  title: 'Are you sure?',
  message: 'This action cannot be undone.',
  subject: '',
  confirmLabel: 'Confirm',
  cancelLabel: 'Cancel',
  busy: false,
  variant: 'destructive',
})

const emit = defineEmits<{
  confirm: []
  cancel: []
  'update:open': [value: boolean]
}>()

const isOpen = computed({
  get: () => props.open,
  set: (value: boolean) => emit('update:open', value),
})

function onConfirm() {
  if (props.busy) return
  emit('confirm')
}

function onCancel() {
  if (props.busy) return
  emit('cancel')
  isOpen.value = false
}
</script>

<template>
  <Teleport to="body">
    <Dialog v-model:open="isOpen">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <component
              :is="AlertTriangle"
              class="w-5 h-5 flex-shrink-0"
              :class="variant === 'destructive' ? 'text-destructive' : 'text-primary'"
            />
            {{ title }}
          </DialogTitle>
          <DialogDescription>
            {{ message }}
            <strong v-if="subject" class="text-foreground font-medium">{{ subject }}</strong>
          </DialogDescription>
        </DialogHeader>

        <DialogFooter class="pt-2">
          <Button variant="outline" :disabled="busy" @click="onCancel">
            {{ cancelLabel }}
          </Button>
          <Button :variant="variant" :disabled="busy" @click="onConfirm">
            <Loader2 v-if="busy" class="w-4 h-4 mr-2 animate-spin" />
            {{ confirmLabel }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Teleport>
</template>