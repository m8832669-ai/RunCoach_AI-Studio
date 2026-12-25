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
  const { state, updateState, setOpenModal, acceptChatProposal, dismissChatProposal } = useApp();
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
    <ModalShell title="AI 跑步教練對話" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="flex flex-col h-[calc(100vh-112px)]">
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5 pb-3 flex flex-col">
          {state.chat.length === 0 ? (
            <div className="rounded-[18px] border border-dashed border-white/16 bg-[#11161e] p-5 text-center space-y-3 mt-3">
              <Sparkles className="w-7 h-7 text-[#22c55e] mx-auto" />
              <div className="text-[14px] font-bold text-[#f3f6fb]">直接聊聊你的身體狀況與課表疑問</div>
              <p className="text-[12px] text-[#8b96a8] leading-relaxed">
                教練會在安全護欄內給出調整提案（僅減量、放慢或移到休跑日，不會擅自加速）。
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {['今天雙腿有點酸，要減量嗎？', '把明天的品質課移到週五', '評估我這週的負荷狀態'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSend(q)}
                    className="px-3 py-1.5 rounded-full bg-[#171e29] border border-white/12 text-[12px] font-semibold text-[#f3f6fb] hover:border-[rgba(34,197,94,0.55)] transition"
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
                className={`max-w-[88%] rounded-[18px] px-[14px] py-3 text-[14px] leading-[1.5] whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#f43f5e] text-white rounded-br-[5px]'
                    : 'bg-[#171e29] border border-white/8 text-[#f3f6fb] rounded-bl-[5px]'
                }`}
              >
                {msg.text}
              </div>

              {msg.proposal ? (
                <div className="mt-2 w-full rounded-[18px] border border-[rgba(56,189,248,0.35)] bg-[#11161e] p-[14px] space-y-2.5">
                  <div className="flex items-center justify-between text-[13px] font-extrabold text-[#f3f6fb]">
                    <span>課表調整提案</span>
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[rgba(245,158,11,0.14)] text-[#f59e0b]">
                      {msg.proposal.status === 'accepted'
                        ? '已套用'
                        : msg.proposal.status === 'dismissed'
                          ? '已略過'
                          : msg.proposal.changeType}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#f3f6fb]/90 leading-[1.5]">{msg.proposal.intro}</p>
                  <div className="rounded-[14px] border border-white/8 bg-black/28 overflow-hidden text-[12px] tabular-nums">
                    <div className="px-3 py-2.5 border-b border-white/8 opacity-65 line-through">
                      原定：{msg.proposal.orig.date.slice(5)} {msg.proposal.orig.title}（{msg.proposal.orig.distKm} km）
                    </div>
                    <div className="px-3 py-2.5 bg-[rgba(34,197,94,0.06)] text-[#86efac] font-bold">
                      調整：{msg.proposal.next.removeWorkout ? '改為休跑日' : `${msg.proposal.next.date.slice(5)} ${msg.proposal.next.title}（${msg.proposal.next.distKm} km）`}
                    </div>
                  </div>
                  {msg.proposal.status === 'pending' ? (
                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => acceptChatProposal(msg.proposal!.id)}
                        className="py-2.5 rounded-full bg-[#22c55e] text-[#052e16] font-extrabold text-[13px]"
                      >
                        套用提案
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissChatProposal(msg.proposal!.id)}
                        className="py-2.5 rounded-full bg-[#171e29] border border-white/16 text-[#f3f6fb] font-bold text-[13px]"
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
            <div className="self-start max-w-[88%] rounded-[18px] rounded-bl-[5px] bg-[#171e29] border border-white/8 px-[14px] py-3 text-[13px] italic text-[#8b96a8]">
              教練思考中…
            </div>
          ) : null}
          <div ref={endRef} />
        </div>

        <div className="pt-[10px] border-t border-white/8 bg-[#07090d]/[0.95] flex items-center gap-2">
          {supportsSpeech ? (
            <button
              type="button"
              onClick={toggleMic}
              aria-label="語音輸入"
              className={`w-11 h-11 rounded-full border flex items-center justify-center shrink-0 transition ${
                listening ? 'bg-[#f43f5e] border-rose-300 text-white' : 'bg-[#171e29] border-white/16 text-[#8b96a8]'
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
            placeholder="問問 RunCoach..."
            className="flex-1 h-11 rounded-full bg-[#171e29] border border-white/16 px-4 text-[14px] text-white placeholder:text-[#5d6778] focus:outline-none focus:border-[#f43f5e]"
          />
          <button
            type="button"
            disabled={busy || !input.trim()}
            onClick={() => void handleSend()}
            aria-label="送出訊息"
            className="h-11 px-4 rounded-full bg-[#f43f5e] text-white font-bold text-[13px] inline-flex items-center gap-1 shrink-0 disabled:opacity-40 active:scale-95 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>送出</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
