// Event bus for the guest "My Activity" dashboard message feed.
//
// PER-USER channels keyed by user id. When a new message is posted in a thread
// the guest participates in, the message endpoint broadcasts a `new_message`
// event to the guest's channel so the Messages tab can update its unread badge,
// preview and ordering live — without a page reload.
//
// Note: unread COUNTERS are pushed separately via the dashboard channels in
// eventBus.ts (dashboardNotifier), which computes the authoritative per-viewer
// count. This bus only carries the message payload for the chat list itself.

const myActivityChannels = new Map<number, Set<NodeJS.WritableStream>>()

export function addMyActivityClient(userId: number, stream: NodeJS.WritableStream) {
  if (!myActivityChannels.has(userId)) {
    myActivityChannels.set(userId, new Set())
  }
  myActivityChannels.get(userId)!.add(stream)
  console.log(`[EventBus] My-activity client added for user ${userId}. Total: ${myActivityChannels.size}`)
}

export function removeMyActivityClient(userId: number, stream: NodeJS.WritableStream) {
  const channel = myActivityChannels.get(userId)
  if (channel) {
    channel.delete(stream)
    if (channel.size === 0) {
      myActivityChannels.delete(userId)
    }
    console.log(`[EventBus] My-activity client removed for user ${userId}. Remaining users: ${myActivityChannels.size}`)
  }
}

export function hasMyActivityClient(userId: number): boolean {
  const channel = myActivityChannels.get(userId)
  return !!channel && channel.size > 0
}

export function getMyActivityUserIds(): number[] {
  return [...myActivityChannels.keys()]
}

export function broadcastToMyActivity(userId: number, event: any) {
  const channel = myActivityChannels.get(userId)
  if (!channel || channel.size === 0) {
    return
  }

  const message = `data: ${JSON.stringify(event)}\n\n`

  channel.forEach(stream => {
    try {
      stream.write(message)
    } catch (e) {
      removeMyActivityClient(userId, stream)
    }
  })

  console.log(`[EventBus] Broadcasted event to ${channel.size} my-activity clients for user ${userId}`)
}