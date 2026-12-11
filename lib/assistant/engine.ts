import { assertCredits, recordUsage, onApiError } from '../aiCredits';
import { aiMode } from '../aiQueue';
import Anthropic from '@anthropic-ai/sdk';
import { anthropicClient } from '../anthropicClient';
import prisma from '@/lib/prisma';
import * as activity from '@/lib/activity';
import { getActor } from '@/lib/auth';
import { readFile } from '@/lib/storage';
import { sqlNow } from '@/lib/time';
import { API_TOOLS, getTool, missingNeed, validate, riskOf, serializeResult } from './tools';
import { deniedMessage, ACTION_LABEL } from '@/lib/permissions';
import { NOT_ADMIN_NOTE, SYSTEM_PROMPT } from './prompt';

const MODEL = process.env.ASSISTANT_MODEL || 'claude-opus-5-5';
const MAX_STEPS = 30;
// Stored in place of an image's base64 so history stays small; expanded to the identical bytes on
// every request, which keeps the history append-only from the API's point of view.
const IMAGE_MARKER = '__image_library__:';

const getClient = anthropicClient;

async function loadConversation(id): Promise<any> {
  const row = await prisma.assistant_conversations.findUnique({ where: { id } });
  if (!row) return null;
  const conv = { ...row, messages: JSON.parse(row.messages || '[]'), pending: row.pending ? JSON.parse(row.pending) : null };
  return recoverStale(conv);
}

// Conversations this server process is working on now (sendMessage or decide in progress).
const liveRuns: Set<number> = ((globalThis as any).__assistantLiveRuns ||= new Set<number>());
const STALE_MS = 15 * 60000;
const sqlMs = (t: string | null | undefined) => Date.parse(String(t || '').replace(' ', 'T') + 'Z');

// A conversation left 'running' by a restart or a run that never came back (no run in this process
// and nothing saved for 15 minutes) is put back to idle, so the person can carry on. Tool calls left
// without an answer are answered, which keeps the history valid for the API.
async function recoverStale(conv) {
  if (conv.status !== 'running' || liveRuns.has(conv.id)) return conv;
  const at = sqlMs(conv.updated_at);
  if (Number.isFinite(at) && Date.now() - at < STALE_MS) return conv;
  closeDanglingToolUses(conv, 'Not finished: the run stopped (the server restarted or the step did not come back). Check the dashboard for what was done before trying again.');
  const r = await prisma.assistant_conversations.updateMany({ where: { id: conv.id, status: 'running', updated_at: conv.updated_at }, data: { status: 'idle', messages: JSON.stringify(conv.messages), updated_at: sqlNow() } });
  if (r.count === 1) conv.status = 'idle';
  return conv;
}

// Marks the conversation as worked on by this process while fn runs.
async function live<T>(id: number, fn: () => Promise<T>): Promise<T> {
  liveRuns.add(id);
  try {
    return await fn();
  } finally {
    liveRuns.delete(id);
  }
}

async function saveConversation(conv) {
  await prisma.assistant_conversations.update({
    where: { id: conv.id },
    data: {
      title: conv.title,
      messages: JSON.stringify(conv.messages),
      pending: conv.pending ? JSON.stringify(conv.pending) : null,
      status: conv.status,
      updated_at: sqlNow(),
    },
  });
}

async function createConversation(title, createdBy = null) {
  const r = await prisma.assistant_conversations.create({ data: { title, status: 'idle', created_by: createdBy } });
  return loadConversation(r.id);
}

function imageBlockFor(imageId) {
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: `${IMAGE_MARKER}${imageId}` } };
}

// PORT NOTE: now async; model_path is a storage key read via lib/storage readFile (null = missing).
async function expandImages(messages) {
  return Promise.all(
    messages.map(async (m) => {
      if (!Array.isArray(m.content)) return m;
      let changed = false;
      const content = await Promise.all(
        m.content.map(async (b) => {
          if (b.type === 'image' && typeof b.source?.data === 'string' && b.source.data.startsWith(IMAGE_MARKER)) {
            const imageId = Number(b.source.data.slice(IMAGE_MARKER.length));
            const img = await prisma.image_library.findUnique({ where: { id: imageId }, select: { model_path: true } });
            const bytes = img && img.model_path ? await readFile(img.model_path) : null;
            if (!bytes) {
              changed = true;
              return { type: 'text', text: `[Attached image ${imageId} is no longer available]` };
            }
            changed = true;
            return { ...b, source: { ...b.source, data: bytes.toString('base64') } };
          }
          return b;
        })
      );
      return changed ? { ...m, content } : m;
    })
  );
}

// If a run was stopped after the model asked for tools but before their results were stored, the
// history would end with unanswered tool_use blocks, which the API rejects. Answer them.
function closeDanglingToolUses(conv, reason) {
  const last = conv.messages[conv.messages.length - 1];
  if (!last || last.role !== 'assistant' || !Array.isArray(last.content)) return;
  const toolUses = last.content.filter((b) => b.type === 'tool_use');
  if (!toolUses.length) return;
  conv.messages.push({
    role: 'user',
    content: toolUses.map((tu) => ({ type: 'tool_result', tool_use_id: tu.id, content: reason, is_error: true })),
  });
}

async function recordChange(conv, toolName, change) {
  const r = await prisma.site_changes.create({
    data: {
      conversation_id: conv.id,
      tool: toolName,
      summary: change.summary,
      target_type: change.targetType || null,
      target_id: change.targetId || null,
      undo: change.undo ? JSON.stringify(change.undo) : null,
    },
  });
  await activity.log('assistant.site_change', {
    entityType: change.targetType || 'site',
    entityId: Number(change.targetId) || null,
    details: change.summary,
    actor: `Assistant (approved by ${await getActor()})`,
    source: 'assistant',
  });
  return Number(r.id);
}

const deniedTo = (action) => `${deniedMessage(action)} Tell the user this is not open to their role (it needs "${ACTION_LABEL[action]}"); someone with that access can do it.`;

// me: the person asking (getMe), so a tool shows only what their role may see.
async function runTool(conv, name, input, emit, toolUseId, me) {
  const tool = getTool(name);
  emit({ type: 'tool_start', toolUseId, name, summary: tool.summarize(input) });
  try {
    // The permission is checked for the person running it now: for a write tool, the person who
    // approved the card (the card itself was refused earlier to someone without it).
    const missing = await missingNeed(me, name, input);
    if (missing) throw new Error(deniedTo(missing));
    const out = await tool.run(input, { conversationId: conv.id, emit, me });
    let result = tool.kind === 'write' ? out.result : out;
    let changeId: number | null = null;
    if (tool.kind === 'write' && out.change) {
      changeId = await recordChange(conv, name, out.change);
      result = { ...result, change_id: changeId, note: 'Change recorded. The user can undo it from the dashboard.' };
    }
    emit({ type: 'tool_result', toolUseId, name, ok: true, changeId });
    return { type: 'tool_result', tool_use_id: toolUseId, content: serializeResult(result) };
  } catch (err: any) {
    emit({ type: 'tool_result', toolUseId, name, ok: false, error: err.message });
    return { type: 'tool_result', tool_use_id: toolUseId, content: `Error: ${err.message}`, is_error: true };
  }
}

// The model's tool calls of one step: read tools run now; write tools become approval cards, with a
// preview, unless the person's role cannot make that change (then the model is told so, no card).
async function proposeTools(conv, toolUses, emit, me) {
  const readResults: any[] = [];
  const actions: any[] = [];
  for (const tu of toolUses) {
    const tool = getTool(tu.name);
    if (!tool) {
      readResults.push({ type: 'tool_result', tool_use_id: tu.id, content: `Unknown tool "${tu.name}"`, is_error: true });
      continue;
    }
    const invalid = validate(tool.input_schema, tu.input);
    if (invalid) {
      readResults.push({ type: 'tool_result', tool_use_id: tu.id, content: `Invalid input: ${invalid}`, is_error: true });
      continue;
    }
    if (tool.kind === 'read') {
      readResults.push(await runTool(conv, tu.name, tu.input, emit, tu.id, me));
      continue;
    }
    // No card for a change this person's role cannot make: it would only be refused when approved.
    const missing = await missingNeed(me, tu.name, tu.input);
    if (missing) {
      emit({ type: 'tool_start', toolUseId: tu.id, name: tu.name, summary: tool.summarize(tu.input) });
      emit({ type: 'tool_result', toolUseId: tu.id, name: tu.name, ok: false, error: deniedMessage(missing) });
      readResults.push({ type: 'tool_result', tool_use_id: tu.id, content: `Error: ${deniedTo(missing)}`, is_error: true });
      continue;
    }
    let preview: any = null;
    if (tool.preview) {
      try {
        preview = await tool.preview(tu.input, { conversationId: conv.id, me });
      } catch (err: any) {
        preview = { problem: `Could not build a preview: ${err.message}` };
      }
    }
    actions.push({ toolUseId: tu.id, name: tu.name, input: tu.input, summary: tool.summarize(tu.input), risk: riskOf(tool, tu.input), preview });
  }
  return { readResults, actions };
}

async function runLoop(conv, emit, signal, me) {
  const client = getClient();
  conv.status = 'running';
  await saveConversation(conv);

  try {
    let jsonRetries = 0;
    // A step Anthropic answered with a server error (5xx, e.g. "503 credential validation failed")
    // after the SDK's own retries: tried once more after a pause, without the server-side fallback.
    let serverRetry = false;
    for (let step = 0; step < MAX_STEPS; step++) {
      // The assistant works with the dashboard's tools in a live conversation, so it runs on the API
      // only. In Testing mode it is off; ask Claude Code instead.
      if ((await aiMode()) === 'testing') throw new Error('Testing mode is on, so the assistant is off (it would use API credits). Ask Claude Code instead, or an admin can switch to Live mode in Settings > AI credits.');
      await assertCredits();
      const stream = client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: 32000,
          betas: serverRetry ? ['thinking-display-updates-2026-08-18'] : ['server-side-fallback-2026-07-01', 'thinking-display-updates-2026-08-18'],
          ...(serverRetry ? {} : { fallbacks: 'default' }),
          // The model's short notes between tool calls come back as thinking blocks on this model;
          // "updates" returns them as readable text (reasoning itself stays hidden).
          thinking: { type: 'adaptive', display: 'updates' },
          output_config: { effort: 'high' },
          cache_control: { type: 'ephemeral' },
          system: me?.role === 'admin' ? SYSTEM_PROMPT : SYSTEM_PROMPT + NOT_ADMIN_NOTE,
          tools: API_TOOLS,
          messages: await expandImages(conv.messages),
        },
        { signal }
      );
      stream.on('text', (text) => emit({ type: 'text_delta', text }));
      stream.on('streamEvent', (event) => {
        if (event.type === 'content_block_start' && event.content_block.type === 'thinking') emit({ type: 'progress_start' });
        if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking) {
          emit({ type: 'progress_delta', text: event.delta.thinking });
        }
      });

      let message;
      try {
        message = await stream.finalMessage();
        jsonRetries = 0;
        await recordUsage({ model: message.model || MODEL, usage: message.usage, feature: 'assistant' });
      } catch (err: any) {
        // A failed attempt is billed for what it used so far: record it for the credit estimate.
        const partial = !message && (stream as any).currentMessage?.usage;
        if (partial) await recordUsage({ model: MODEL, usage: partial, feature: 'assistant' }).catch(() => {});
        await onApiError(err, (client as any).keyKind);
        if (!signal.aborted && err instanceof Anthropic.APIError && Number(err.status) >= 500 && !serverRetry) {
          serverRetry = true;
          emit({ type: 'notice', text: `Anthropic answered with a temporary server error (${err.status}). Trying again in a few seconds…` });
          await new Promise((r) => setTimeout(r, 5000));
          step--;
          continue;
        }
        if (signal.aborted || err instanceof Anthropic.APIError || jsonRetries++ >= 2) throw err;
        emit({ type: 'notice', text: 'Retrying a step that came back malformed…' });
        continue;
      }

      conv.messages.push({ role: 'assistant', content: message.content });
      await saveConversation(conv);
      emit({ type: 'assistant_turn_end' });

      if (message.stop_reason === 'pause_turn') continue;
      if (message.stop_reason === 'refusal') {
        emit({ type: 'notice', text: 'The AI declined this request.' });
        break;
      }

      const toolUses = message.content.filter((b) => b.type === 'tool_use');
      if (!toolUses.length) break;

      if (message.stop_reason === 'max_tokens') {
        conv.messages.push({
          role: 'user',
          content: toolUses.map((tu) => ({
            type: 'tool_result',
            tool_use_id: tu.id,
            is_error: true,
            content: 'Your tool input was cut off because the response was too long. Make the change in smaller pieces.',
          })),
        });
        await saveConversation(conv);
        continue;
      }

      const { readResults, actions } = await proposeTools(conv, toolUses, emit, me);

      if (actions.length) {
        conv.pending = { readResults, actions };
        conv.status = 'awaiting_approval';
        await saveConversation(conv);
        emit({ type: 'approval_required', actions });
        return;
      }

      conv.messages.push({ role: 'user', content: readResults });
      await saveConversation(conv);
    }
    conv.status = 'idle';
    await saveConversation(conv);
  } catch (err: any) {
    closeDanglingToolUses(conv, signal.aborted ? 'Stopped by the user before this ran.' : `Not run: ${err.message}`);
    conv.status = 'idle';
    await saveConversation(conv);
    throw err;
  }
}

// A new user message. If actions were waiting for approval, they are declined first (the user
// moved on), all inside one user turn so the history stays valid.
async function sendMessage({ conversationId, text, imageIds = [], actor = null, me = null }: any, emit, signal) {
  let conv = conversationId ? await loadConversation(conversationId) : null;
  if (conversationId && !conv) throw new Error('Conversation not found');
  if (conv && conv.status === 'running') throw new Error('The assistant is still working on the previous message. Stop it first.');
  if (conv) {
    // Claim the conversation atomically so two quick sends cannot both run.
    const claim = await prisma.assistant_conversations.updateMany({ where: { id: conv.id, status: { not: 'running' } }, data: { status: 'running' } });
    if (claim.count !== 1) throw new Error('The assistant is still working on the previous message. Stop it first.');
    conv.status = 'running';
  }
  if (!conv) conv = await createConversation((text || 'New conversation').replace(/<attached_document[\s\S]*$/, '').trim().slice(0, 70) || 'New conversation', actor);
  emit({ type: 'conversation', id: conv.id, title: conv.title });
  liveRuns.add(conv.id);
  try {
    return await continueMessage(conv, { text, imageIds, me }, emit, signal);
  } finally {
    liveRuns.delete(conv.id);
  }
}

async function continueMessage(conv, { text, imageIds, me }: any, emit, signal) {
  const content: any[] = [];
  if (conv.pending) {
    content.push(...conv.pending.readResults);
    for (const a of conv.pending.actions) {
      content.push({ type: 'tool_result', tool_use_id: a.toolUseId, content: 'Not approved: the user sent a new message instead. Do not retry unless they ask.' });
    }
    conv.pending = null;
  }
  const images = imageIds.length
    ? await prisma.image_library.findMany({ where: { id: { in: imageIds } }, select: { id: true, filename: true, width: true, height: true }, orderBy: { id: 'asc' } })
    : [];
  for (const img of images) content.push(imageBlockFor(img.id));
  const imageNotes = images
    .map((img) => `[Attached image_id ${img.id}: ${img.filename}${img.width ? `, ${img.width}x${img.height}px` : ''}.]`)
    .join('\n');
  content.push({ type: 'text', text: [text || '', imageNotes].filter(Boolean).join('\n\n') || '(image attached)' });
  conv.messages.push({ role: 'user', content });
  await saveConversation(conv);

  await runLoop(conv, emit, signal, me);
  return conv.id;
}

// The user approved and/or rejected the pending actions.
async function decide({ conversationId, decisions, me = null }: any, emit, signal) {
  const conv = await loadConversation(conversationId);
  if (!conv) throw new Error('Conversation not found');
  if (conv.status !== 'awaiting_approval' || !conv.pending) throw new Error('Nothing is waiting for approval in this conversation.');

  // Claim the pending batch atomically so a double-click on Approve cannot run the writes twice.
  const claim = await prisma.assistant_conversations.updateMany({ where: { id: conv.id, status: 'awaiting_approval' }, data: { status: 'running' } });
  if (claim.count !== 1) throw new Error('Nothing is waiting for approval in this conversation.');
  return live(conv.id, () => runDecisions(conv, decisions, me, emit, signal));
}

async function runDecisions(conv, decisions, me, emit, signal) {

  const { readResults, actions } = conv.pending;
  conv.pending = null;
  conv.status = 'running';
  await saveConversation(conv);

  const results: any[] = [...readResults];
  for (const action of actions) {
    const d = (decisions || []).find((x) => x.toolUseId === action.toolUseId);
    if (!d || !d.approve) {
      emit({ type: 'tool_result', toolUseId: action.toolUseId, name: action.name, ok: false, declined: true });
      results.push({
        type: 'tool_result',
        tool_use_id: action.toolUseId,
        content: `The user declined this action${d && d.note ? `, saying: "${d.note}"` : ''}. Do not retry it unless they ask.`,
      });
      continue;
    }
    results.push(await runTool(conv, action.name, action.input, emit, action.toolUseId, me));
  }
  conv.messages.push({ role: 'user', content: results });
  await saveConversation(conv);

  await runLoop(conv, emit, signal, me);
}

export { sendMessage, decide, loadConversation, proposeTools, recoverStale, IMAGE_MARKER, MODEL };
