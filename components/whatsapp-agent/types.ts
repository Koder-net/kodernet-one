// Shared client-side shapes for the WhatsApp Agent admin page.
// Types only from the pure agent modules, so nothing server-side is bundled.
import type { AgentSettings, PublicProvider } from '@/lib/whatsapp-agent/types.ts'

export type WorkerState = {
  instance_name: string
  version: string
  heartbeat_at: string | null
  started_at: string | null
  evolution_connected: boolean | null
  evolution_checked_at: string | null
  last_inbound_at: string | null
  last_reply_at: string | null
  last_alert_at: string | null
  consecutive_failures: number
  consecutive_send_failures: number
  last_error: string | null
}

export type OverviewStats = {
  contacts: number
  awaiting_reply: number
  hot_leads: number
  human_chats: number
  open_alerts: number
  inbound_24h: number
  bot_replies_24h: number
  outbox_pending: number
  providers_enabled: number
  faqs_enabled: number
}

export type Overview = {
  settings: {
    draft: AgentSettings | null
    draft_error: string | null
    published: AgentSettings | null
    published_at: string | null
    published_by: string | null
    paused: boolean
    paused_reason: string | null
    paused_at: string | null
    updated_at: string | null
  }
  worker: WorkerState | null
  worker_online: boolean
  stats: OverviewStats
  can_configure: boolean
  secret_configured: boolean
  sheets_configured: boolean
}

export type Conversation = {
  id: string
  remote_jid: string
  phone: string | null
  push_name: string | null
  lead_status: string
  bot_mode: string
  assigned_to: string | null
  assigned_name: string | null
  language: string | null
  business_type: string | null
  shop_name: string | null
  district: string | null
  lead_summary: string
  notes: string
  last_inbound_at: string | null
  last_outbound_at: string | null
  last_message_at: string | null
  created_at: string
  last_direction: string | null
  last_sender: string | null
  last_body: string | null
  last_message_created_at: string | null
}

export type ConversationMessage = {
  id: string
  wa_message_id: string | null
  direction: string
  sender: string
  kind: string
  body: string
  status: string
  provider_id: string | null
  model: string | null
  latency_ms: number | null
  guardrail: string | null
  error: string | null
  created_at: string
  sent_at: string | null
}

export type ConversationAlert = {
  id: string
  kind: string
  title: string
  detail: string
  notify_status: string
  acknowledged_at: string | null
  created_at: string
}

export type ConversationDetail = {
  contact: Conversation
  messages: ConversationMessage[]
  alerts: ConversationAlert[]
}

export type AlertListItem = {
  id: string
  contact_id: string | null
  kind: string
  title: string
  detail: string
  notify_status: string
  notified_at: string | null
  acknowledged_at: string | null
  acknowledged_by: string | null
  created_at: string
  shop_name: string | null
  business_type: string | null
  push_name: string | null
  phone: string | null
  district: string | null
  lead_status: string | null
}

export type ProviderPresetView = {
  id: string
  label: string
  base_url: string
  key_url: string
  models_note: string
  suggested_models: string[]
}

export type ProvidersResponse = {
  providers: PublicProvider[]
  presets: ProviderPresetView[]
  secret_configured: boolean
  can_configure: boolean
}

export type FaqEntry = {
  id: string
  code: string
  topic: string
  question: string
  answer: string
  language: string
  enabled: boolean
  source: string
  updated_at: string
}

export type FaqImportPreview = {
  dryRun: boolean
  tab: string
  rows: {
    code: string
    topic: string
    question: string
    answer: string
    language: string
    enabled: boolean
  }[]
  issues: { rowNumber: number; reason: string }[]
  imported?: number
  hidden?: number
}
