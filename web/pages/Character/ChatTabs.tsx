import { A } from '@solidjs/router'
import { Component } from 'solid-js'

/** Switches between conversations with characters and plain conversations with an AI model */
export const ChatTabs: Component<{ active: 'characters' | 'assistant' }> = (props) => {
  const style = 'rounded-md px-3 py-1 text-sm hover:bg-[var(--bg-700)]'
  return (
    <div class="mb-2 flex shrink-0 gap-1" role="navigation" aria-label="Chat modes">
      <A
        href="/chats"
        class={style}
        classList={{ 'bg-[var(--hl-800)]': props.active === 'characters' }}
      >
        Characters
      </A>
      <A
        href="/ai"
        class={style}
        classList={{ 'bg-[var(--hl-800)]': props.active === 'assistant' }}
      >
        AI Chat
      </A>
    </div>
  )
}
