import React, { useEffect, useRef, useState } from 'react';
import { Mic, Send, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { buildChatContextPrompt } from '../../ai/prompts';
import { buildChatWorkoutProposal, parseChatProposalFromText } from '../../ai/chatProposals';
import { callGemini } from '../../services/gemini';
import { ModalShell } from '../shared/Primitives';

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatModal() {
  const { state, updateState, setOpenModal, acceptChatProposal, dismissChatProposal, showToast } = useApp();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecLike | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.chat.length, busy]);

  const supportsSpeech =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  const toggleMic = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'zh-TW';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const txt = e.results?.[0]?.[0]?.transcript || '';
      if (txt) setInput((prev) => `${prev}${prev ? ' ' : ''}${txt}`);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || busy) return;
    if (!state.geminiKey) {
      showToast('請先於「設定」填入 Gemini API 金鑰');
      return;
    }
    setInput('');
    setBusy(true);
    updateState((d) => {
      d.chat = [...d.chat, { role: 'user', text }];
    });

    try {
      const prompt = buildChatContextPrompt(state, text);
      const res = await callGemini(state, prompt);
      const { cleanText, rawProposal } = parseChatProposalFromText(res.text);
      const prop = buildChatWorkoutProposal(state, rawProposal);
      updateState(
        (d) => {
          d.chat = [
            ...d.chat,
            {
              role: 'ai',
              text: cleanText || res.text,
              proposal: prop,
            },
          ];
          d.geminiModel = res.model;
        },
        { markCloudDirty: false }
      );
    } catch (e) {
      updateState((d) => {
        d.chat = [
          ...d.chat,
          { role: 'ai', text: e instanceof Error ? e.message : '目前無法連線至 AI 教練。' },
        ];
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="AI 跑步教練對話" onClose={() => setOpenModal(null)} maxWidthClass="max-w-2xl">
      <div className="flex flex-col h-[calc(100vh-118px)]">
        <div className="flex-1 overflow-y-auto space-y-3 pr-1 pb-3">
          {state.chat.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 bg-[#11161e] p-5 text-center space-y-3 mt-4">
              <Sparkles className="w-7 h-7 text-emerald-400 mx-auto" />
              <div className="text-sm font-bold text-slate-100">直接聊聊你的身體狀況與課表疑問</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                教練會在安全護欄內給出調整提案（僅減量、放慢或移到休跑日，不會擅自加速）。
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {['今天雙腿有點酸，要減量嗎？', '把明天的品質課移到週五', '評估我這週的負荷狀態'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSend(q)}
                    className="px-3 py-1.5 rounded-full bg-[#171e29] border border-white/12 text-xs font-semibold text-slate-200 hover:border-emerald-500/50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {state.chat.map((msg, i) => (
            <div key={i} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[86%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'bg-[#171e29] border border-white/10 text-slate-100'
                }`}
              >
                {msg.text}
              </div>

              {msg.proposal ? (
                <div className="mt-2 max-w-[90%] w-full sm:w-96 rounded-2xl border border-amber-400/45 bg-amber-500/10 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-extrabold text-amber-200">
                    <span>課表調整提案 · {msg.proposal.changeType}</span>
                    <span className="text-[11px] opacity-80">
                      {msg.proposal.status === 'accepted'
                        ? '已套用'
                        : msg.proposal.status === 'dismissed'
                          ? '已略過'
                          : '待確認'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-200">{msg.proposal.intro}</p>
                  <div className="text-[11px] text-slate-300 tabular-nums space-y-0.5">
                    <div>原定：{msg.proposal.orig.date.slice(5)} {msg.proposal.orig.title}（{msg.proposal.orig.distKm} km）</div>
                    <div className="text-amber-300 font-bold">
                      調整：{msg.proposal.next.removeWorkout ? '改為休跑日' : `${msg.proposal.next.date.slice(5)} ${msg.proposal.next.title}（${msg.proposal.next.distKm} km）`}
                    </div>
                  </div>
                  {msg.proposal.status === 'pending' ? (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => acceptChatProposal(msg.proposal!.id)}
                        className="px-3.5 py-1.5 rounded-full bg-amber-400 text-slate-950 font-extrabold text-xs"
                      >
                        套用提案
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissChatProposal(msg.proposal!.id)}
                        className="px-3.5 py-1.5 rounded-full bg-white/10 text-slate-200 font-bold text-xs"
                      >
                        略過
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}

          {busy ? (
            <div className="text-xs text-slate-400 px-2">教練思考中…</div>
          ) : null}
          <div ref={endRef} />
        </div>

        <div className="pt-2 border-t border-white/10 flex items-center gap-2">
          {supportsSpeech ? (
            <button
              type="button"
              onClick={toggleMic}
              aria-label="語音輸入"
              className={`w-11 h-11 rounded-full border flex items-center justify-center shrink-0 transition ${
                listening ? 'bg-rose-500 border-rose-300 text-white' : 'bg-[#171e29] border-white/15 text-slate-300'
              }`}
            >
              <Mic className="w-4 h-4" />
            </button>
          ) : null}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="輸入訊息給 RunCoach…"
            className="flex-1 h-11 rounded-full bg-[#171e29] border border-white/15 px-4 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            disabled={busy || !input.trim()}
            onClick={() => void handleSend()}
            aria-label="送出訊息"
            className="w-11 h-11 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-emerald-400"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
