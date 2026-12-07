// Event Bus for SSE broadcasting
// Manages client connections per annotation channel AND per gallery channel
// - Annotation channels: keyed by annotationId (thread-level, for open thread views)
// - Gallery channels: keyed by `galleryId:imageId` (for thread list views / badge updates)

const annotationChannels = new Map<number, Set<NodeJS.WritableStream>>()
const galleryChannels = new Map<string, Set<NodeJS.WritableStream>>()

// --- Annotation-level channels ---

export function addClient(annotationId: number, stream: NodeJS.WritableStream) {
  if (!annotationChannels.has(annotationId)) {
    annotationChannels.set(annotationId, new Set())
  }
  annotationChannels.get(annotationId)!.add(stream)
  console.log(`[EventBus] Client added to annotation ${annotationId}. Total clients: ${annotationChannels.get(annotationId)!.size}`)
}

export function removeClient(annotationId: number, stream: NodeJS.WritableStream) {
  const channel = annotationChannels.get(annotationId)
  if (channel) {
    channel.delete(stream)
    if (channel.size === 0) {
      annotationChannels.delete(annotationId)
    }
    console.log(`[EventBus] Client removed from annotation ${annotationId}. Remaining clients: ${channel.size}`)
  }
}

export function broadcastToAnnotation(annotationId: number, event: any) {
  const channel = annotationChannels.get(annotationId)
  if (!channel || channel.size === 0) {
    return
  }

  const message = `data: ${JSON.stringify(event)}\n\n`

  channel.forEach(stream => {
    try {
      stream.write(message)
    } catch (e) {
      // Stream closed, remove client
      removeClient(annotationId, stream)
    }
  })

  console.log(`[EventBus] Broadcasted event to ${channel.size} clients for annotation ${annotationId}`)
}

export function getChannelSize(annotationId: number): number {
  return annotationChannels.get(annotationId)?.size || 0
}

// --- Gallery-level channels (for thread list badge updates) ---

export function galleryKey(galleryId: number, imageId: number): string {
  return `${galleryId}:${imageId}`
}

export function addGalleryClient(galleryId: number, imageId: number, stream: NodeJS.WritableStream) {
  const key = galleryKey(galleryId, imageId)
  if (!galleryChannels.has(key)) {
    galleryChannels.set(key, new Set())
  }
  galleryChannels.get(key)!.add(stream)
  console.log(`[EventBus] Client added to gallery ${key}. Total clients: ${galleryChannels.get(key)!.size}`)
}

export function removeGalleryClient(galleryId: number, imageId: number, stream: NodeJS.WritableStream) {
  const key = galleryKey(galleryId, imageId)
  const channel = galleryChannels.get(key)
  if (channel) {
    channel.delete(stream)
    if (channel.size === 0) {
      galleryChannels.delete(key)
    }
    console.log(`[EventBus] Client removed from gallery ${key}. Remaining clients: ${channel.size}`)
  }
}

export function broadcastToGallery(galleryId: number, imageId: number, event: any) {
  const key = galleryKey(galleryId, imageId)
  const channel = galleryChannels.get(key)
  if (!channel || channel.size === 0) {
    return
  }

  const message = `data: ${JSON.stringify(event)}\n\n`

  channel.forEach(stream => {
    try {
      stream.write(message)
    } catch (e) {
      removeGalleryClient(galleryId, imageId, stream)
    }
  })

  console.log(`[EventBus] Broadcasted event to ${channel.size} gallery clients for ${key}`)
}
// --- Dashboard channels (for the Annotations & Interest admin dashboard) ---
// PER-USER channels: each admin/user gets their own channel keyed by their user ID.
// This is essential because unread counters are computed per-viewer (based on each
// viewer's last_read_at), so a broadcast to all clients would reset/increment the
// WRONG user's counters. Only the viewer whose state changed receives the event.

const dashboardChannels = new Map<number, Set<NodeJS.WritableStream>>()

export function addDashboardClient(userId: number, stream: NodeJS.WritableStream) {
  if (!dashboardChannels.has(userId)) {
    dashboardChannels.set(userId, new Set())
  }
  dashboardChannels.get(userId)!.add(stream)
  console.log(`[EventBus] Dashboard client added for user ${userId}. Total: ${dashboardChannels.size}`)
}

export function removeDashboardClient(userId: number, stream: NodeJS.WritableStream) {
  const channel = dashboardChannels.get(userId)
  if (channel) {
    channel.delete(stream)
    if (channel.size === 0) {
      dashboardChannels.delete(userId)
    }
    console.log(`[EventBus] Dashboard client removed for user ${userId}. Remaining users: ${dashboardChannels.size}`)
  }
}

export function getDashboardUserIds(): number[] {
  return [...dashboardChannels.keys()]
}

/**
 * Check whether a user currently has any connected dashboard/SSE client
 * (admin dashboard or guest "My Activity" dashboard). Used by the notifier to
 * decide whether the (relatively expensive) per-thread message broadcast is
 * needed at all.
 */
export function hasDashboardClient(userId: number): boolean {
  const channel = dashboardChannels.get(userId)
  return !!channel && channel.size > 0
}

export function broadcastToDashboard(userId: number, event: any) {
  const channel = dashboardChannels.get(userId)
  if (!channel || channel.size === 0) {
    return
  }

  const message = `data: ${JSON.stringify(event)}\n\n`

  channel.forEach(stream => {
    try {
      stream.write(message)
    } catch (e) {
      removeDashboardClient(userId, stream)
    }
  })

  console.log(`[EventBus] Broadcasted event to ${channel.size} dashboard clients for user ${userId}`)
}
