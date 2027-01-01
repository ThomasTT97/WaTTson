import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Activity,
  ChatMessage,
  Wellness,
  AnnualPowerCurve,
  WeeklyBriefing,
  DailySuggestion,
  TrainingMode,
  TrainingMethodology,
  SupplementaryDiscipline
} from '../types';
import { streamChatMessage } from '../services/geminiService';
import {
  Bot,
  ArrowUp,
  Square,
  Sparkles,
  Copy,
  Check,
  ChevronDown,
  Calendar,
  Zap,
  TrendingUp,
  X,
  Flame,
  CheckCircle2,
  ChevronRight
} from 'lucide-react';
import { User as FirebaseUser } from 'firebase/auth';
import { motion, AnimatePresence } from 'motion/react';

interface ChatWindowProps {
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  isChatLoading: boolean;
  setIsChatLoading: (loading: boolean) => void;
  chatContextSummary: {
    dayLabel: string;
    todayText: string;
    tomorrowText: string;
  };
  userGoal: string;
  stats: {
    total7DayLoad: number;
    readiness: number;
    avgWeeklyLoad?: number;
    [key: string]: any;
  };
  suggestion: DailySuggestion | null;
  activities: Activity[] | null;
  wellnessData: Wellness[];
  powerCurves: AnnualPowerCurve[];
  weeklyBriefing: WeeklyBriefing | null;
  planContext: string | null;
  ftp: number | null;
  currentUser: FirebaseUser | null;
  handleAddTweakFromApp: (directiveText: string, duration?: number, isScheduleUpdate?: boolean) => void;
  handleAddWorkoutFromChat: (tagText: string) => Promise<{ syncedToIntervals: boolean; error?: string } | void> | void;
  safeSetItem: (key: string, value: string) => void;
  syncToCloud: (data: { chatHistoryJson: string }) => void;
  saveUserCloudProfile: (uid: string, data: { chatHistoryJson: string }) => Promise<any>;
  getChatStorageKey: (uid?: string | null) => string;
  getChatClearedKey: (uid?: string | null) => string;
  isActive?: boolean;
  isKeyboardOpen?: boolean;
  trainingMode?: TrainingMode;
  trainingMethodology?: TrainingMethodology;
  supplementaryDisciplines?: SupplementaryDiscipline[];
  preferredModel?: string;
}

const getQuickTopics = (trainingMode?: TrainingMode) => [
  {
    label: trainingMode && trainingMode !== 'cycling' ? "Today's Session" : "Today's Ride",
    query: "What should I focus on for today's session based on my readiness?",
    icon: <Zap size={14} />
  },
  {
    label: 'Training Load',
    query: 'How is my current training load and fatigue trending?',
    icon: <TrendingUp size={14} />
  },
  {
    label: 'Review Week',
    query: 'Can you analyze my recent training sessions and key efforts?',
    icon: <Calendar size={14} />
  },
  {
    label: 'Power Curve',
    query: 'What are my recent power breakthroughs and milestones?',
    icon: <Flame size={14} />
  }
];

const formatMessageTime = (ts?: number): string => {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

export const ChatWindow: React.FC<ChatWindowProps> = (props) => {
  const {
    messages,
    setMessages,
    isChatLoading,
    setIsChatLoading,
    chatContextSummary,
    userGoal,
    stats,
    suggestion,
    activities,
    wellnessData,
    powerCurves,
    weeklyBriefing,
    planContext,
    ftp,
    currentUser,
    handleAddTweakFromApp,
    handleAddWorkoutFromChat,
    safeSetItem,
    saveUserCloudProfile,
    getChatStorageKey,
    getChatClearedKey,
    isActive = false,
    isKeyboardOpen = false,
    trainingMode = 'cycling',
    trainingMethodology = 'polarized',
    supplementaryDisciplines = [],
    preferredModel = 'auto'
  } = props;

  const QUICK_TOPICS = useMemo(() => getQuickTopics(trainingMode), [trainingMode]);

  const [chatInput, setChatInput] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const [showQuickTopics, setShowQuickTopics] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Smooth typing buffer state
  const targetTextRef = useRef<string>('');
  const currentRenderedTextRef = useRef<string>('');
  const animationFrameRef = useRef<number | null>(null);
  const isStreamCompleteRef = useRef<boolean>(false);
  const onTypingCompleteRef = useRef<(() => void) | null>(null);

  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto'
      });
      return;
    }
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceToBottom < 72;
    setIsNearBottom(nearBottom);
    setShowScrollBottomBtn(!nearBottom && el.scrollHeight > el.clientHeight + 80);
  }, []);

  const isNearBottomRef = useRef<boolean>(true);
  useEffect(() => {
    isNearBottomRef.current = isNearBottom;
  }, [isNearBottom]);

  // Smooth progressive text reveal loop
  const startSmoothTyping = useCallback((onComplete: () => void) => {
    onTypingCompleteRef.current = onComplete;
    isStreamCompleteRef.current = false;

    const tick = () => {
      const target = targetTextRef.current;
      const current = currentRenderedTextRef.current;

      if (current.length < target.length) {
        const remaining = target.length - current.length;
        const step = Math.max(1, Math.min(14, Math.ceil(remaining / 5)));
        const nextLen = Math.min(target.length, current.length + step);
        const nextText = target.substring(0, nextLen);
        currentRenderedTextRef.current = nextText;

        setMessages(prev => {
          if (prev.length === 0) return prev;
          const copy = [...prev];
          const lastIdx = copy.length - 1;
          if (copy[lastIdx].role === 'model') {
            copy[lastIdx] = {
              ...copy[lastIdx],
              text: nextText
            };
          }
          return copy;
        });

        if (isNearBottomRef.current) {
          scrollToBottom(false);
        }

        animationFrameRef.current = requestAnimationFrame(tick);
      } else if (isStreamCompleteRef.current) {
        if (animationFrameRef.current) {
          cancelAnimationFrame(animationFrameRef.current);
          animationFrameRef.current = null;
        }
        if (onTypingCompleteRef.current) {
          const cb = onTypingCompleteRef.current;
          onTypingCompleteRef.current = null;
          cb();
        }
      } else {
        animationFrameRef.current = requestAnimationFrame(tick);
      }
    };

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    animationFrameRef.current = requestAnimationFrame(tick);
  }, [scrollToBottom, setMessages]);

  useEffect(() => {
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  // Keep latest message pinned directly above composer on tab open, keyboard resize, and message updates
  useEffect(() => {
    if (!isActive) return;

    scrollToBottom(false);
    const raf = requestAnimationFrame(() => scrollToBottom(false));
    const timer1 = setTimeout(() => scrollToBottom(false), 60);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer1);
    };
  }, [isActive, scrollToBottom]);

  useEffect(() => {
    if (!isActive) return;
    if (isNearBottomRef.current || isKeyboardOpen) {
      const timer = setTimeout(() => scrollToBottom(false), 60);
      return () => clearTimeout(timer);
    }
  }, [isKeyboardOpen, isActive, scrollToBottom]);

  useEffect(() => {
    if (isActive && isNearBottomRef.current) {
      scrollToBottom(true);
    }
  }, [messages.length, scrollToBottom, isActive]);

  const handleStopGenerating = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    isStreamCompleteRef.current = true;
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    onTypingCompleteRef.current = null;
    const flushedText = targetTextRef.current.trim();
    setMessages(prev => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      const lastIdx = copy.length - 1;
      if (copy[lastIdx].role === 'model') {
        if (flushedText) {
          copy[lastIdx] = {
            ...copy[lastIdx],
            text: targetTextRef.current
          };
        } else {
          copy.pop();
        }
      }
      return copy;
    });
    setIsChatLoading(false);
  };

  const handleSendMessage = async (text: string) => {
    if (!text.trim() || isChatLoading) return;

    setShowQuickTopics(false);

    const activeUid = currentUser?.uid;
    if (typeof window !== 'undefined') {
      localStorage.removeItem(getChatClearedKey(activeUid));
    }

    const msgNow = Date.now();
    const userMsg: ChatMessage = {
      id: `msg_u_${msgNow}_${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      text: text.trim(),
      timestamp: msgNow,
      source: 'web'
    };
    const emptyModelMsg: ChatMessage = {
      role: 'model',
      text: '',
      timestamp: msgNow + 1,
      id: `msg_m_${msgNow}_${Math.random().toString(36).slice(2, 7)}`,
      source: 'web'
    };

    const baseMessages = messages.filter(m => m.text && m.text.trim().length > 0);
    setMessages([...baseMessages, userMsg, emptyModelMsg]);
    setChatInput('');
    setIsNearBottom(true);
    isNearBottomRef.current = true;
    if (chatInputRef.current) {
      chatInputRef.current.style.height = 'auto';
    }

    setIsChatLoading(true);

    targetTextRef.current = '';
    currentRenderedTextRef.current = '';
    isStreamCompleteRef.current = false;

    setTimeout(() => scrollToBottom(true), 40);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const safetyTimeout = setTimeout(() => {
      if (!targetTextRef.current.trim()) {
        targetTextRef.current = 'I apologize, but the request timed out. Please try asking again.';
      }
      isStreamCompleteRef.current = true;
      if (!animationFrameRef.current) {
        const finalTxt = targetTextRef.current;
        setMessages(prev => {
          if (prev.length === 0) return prev;
          const copy = [...prev];
          const lastIdx = copy.length - 1;
          if (copy[lastIdx].role === 'model') {
            copy[lastIdx] = { ...copy[lastIdx], text: finalTxt };
          }
          return copy;
        });
        setIsChatLoading(false);
      }
    }, 50000);

    startSmoothTyping(() => {
      clearTimeout(safetyTimeout);
      const rawText = targetTextRef.current;
      const fullText = rawText.trim().length > 0
        ? rawText
        : "I'm sorry, I couldn't generate a reply just now. Please try asking again.";
      const lowerText = fullText.toLowerCase();
      const addWorkoutTag = '[add_workout:';
      const addWorkoutIdx = lowerText.indexOf(addWorkoutTag);
      let handledAddWorkout = false;
      let workoutSpecToLog = '';
      if (addWorkoutIdx !== -1) {
        const closingIdx = fullText.indexOf(']', addWorkoutIdx);
        if (closingIdx !== -1) {
          workoutSpecToLog = fullText.substring(addWorkoutIdx + addWorkoutTag.length, closingIdx).trim();
          if (workoutSpecToLog) {
            handledAddWorkout = true;
          }
        }
      }

      const tagMarker = '[update_plan:';
      const planUpdateIdx = lowerText.indexOf(tagMarker);
      if (!handledAddWorkout && planUpdateIdx !== -1) {
        const closingIdx = fullText.indexOf(']', planUpdateIdx);
        if (closingIdx !== -1) {
          const directive = fullText.substring(planUpdateIdx + tagMarker.length, closingIdx).trim();
          if (directive) {
            handleAddTweakFromApp(directive, undefined, false);
          }
        }
      }

      let syncedMessages: ChatMessage[] | null = null;
      let targetMsgId: string | undefined;
      setMessages(currentMsgs => {
        const copy = [...currentMsgs];
        const lastIdx = copy.length - 1;
        if (lastIdx >= 0 && copy[lastIdx].role === 'model') {
          targetMsgId = copy[lastIdx].id;
          copy[lastIdx] = {
            ...copy[lastIdx],
            text: fullText,
            ...(handledAddWorkout ? { intervalsSyncStatus: 'syncing' as const } : {})
          };
        }
        syncedMessages = copy.slice(-50);
        return copy;
      });

      const persistChatMessages = (msgs: ChatMessage[] | null) => {
        if (!msgs) return;
        const serialized = JSON.stringify(msgs);
        const key = getChatStorageKey(activeUid);
        safeSetItem(key, serialized);
        if (!activeUid) {
          safeSetItem('wattson_chat_history', serialized);
        }
        if (currentUser) {
          saveUserCloudProfile(currentUser.uid, {
            chatHistoryJson: serialized
          }).catch(console.error);
        }
      };

      setIsChatLoading(false);

      setTimeout(() => {
        persistChatMessages(syncedMessages);
      }, 0);

      if (handledAddWorkout && workoutSpecToLog) {
        Promise.resolve(handleAddWorkoutFromChat(workoutSpecToLog))
          .then(result => {
            const nextStatus: ChatMessage['intervalsSyncStatus'] = result?.syncedToIntervals
              ? 'synced'
              : result?.error
              ? 'error'
              : 'local_only';
            const nextError = result?.error;
            let updatedForSave: ChatMessage[] | null = null;
            setMessages(currentMsgs => {
              const copy = [...currentMsgs];
              const matchIdx = targetMsgId
                ? copy.findIndex(m => m.id === targetMsgId)
                : copy.length - 1;
              if (matchIdx >= 0 && copy[matchIdx].role === 'model') {
                copy[matchIdx] = {
                  ...copy[matchIdx],
                  intervalsSyncStatus: nextStatus,
                  intervalsSyncError: nextError
                };
              }
              updatedForSave = copy.slice(-50);
              return copy;
            });
            setTimeout(() => {
              persistChatMessages(updatedForSave);
            }, 0);
          })
          .catch(err => {
            let updatedForSave: ChatMessage[] | null = null;
            setMessages(currentMsgs => {
              const copy = [...currentMsgs];
              const matchIdx = targetMsgId
                ? copy.findIndex(m => m.id === targetMsgId)
                : copy.length - 1;
              if (matchIdx >= 0 && copy[matchIdx].role === 'model') {
                copy[matchIdx] = {
                  ...copy[matchIdx],
                  intervalsSyncStatus: 'error',
                  intervalsSyncError: err?.message || 'Could not push to Intervals.icu.'
                };
              }
              updatedForSave = copy.slice(-50);
              return copy;
            });
            setTimeout(() => {
              persistChatMessages(updatedForSave);
            }, 0);
          });
      }
    });

    try {
      let accumulatedRaw = '';
      await streamChatMessage(
        baseMessages,
        text.trim(),
        {
          goal: userGoal,
          recentLoad: stats.total7DayLoad,
          readiness: suggestion?.readiness_score ?? stats.readiness,
          activities: activities || [],
          wellness: wellnessData || [],
          powerCurves,
          weeklyBriefing,
          suggestion,
          planContext,
          ftp: ftp || 250,
          trainingMode,
          supplementaryDisciplines,
          methodology: trainingMethodology,
          preferredModel
        },
        (chunk) => {
          accumulatedRaw += chunk;
          targetTextRef.current = accumulatedRaw;
        },
        controller.signal
      );
      if (!accumulatedRaw.trim()) {
        targetTextRef.current = "I'm sorry, I couldn't generate a reply just now. Please try asking again.";
      }
      isStreamCompleteRef.current = true;
    } catch (err: any) {
      if (controller.signal.aborted) {
        clearTimeout(safetyTimeout);
        setIsChatLoading(false);
        return;
      }
      console.error('Coaching stream error:', err);
      const msg = err?.message || '';
      const errStatus = err?.status;
      const isExternalProviderError = /Groq|Cerebras|Mistral|OpenRouter|GitHub Models/i.test(msg);
      if (isExternalProviderError) {
        targetTextRef.current = `### Provider Request Failed\n${msg}\n\nCheck **Profile → System Status** or switch the chat model selector above to **Auto (Fallback Chain)** or another configured model.`;
      } else if (errStatus === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit|Too many coaching requests/i.test(msg)) {
        targetTextRef.current = 'waTTson is handling a lot of coaching requests right now—please wait a few seconds and ask again.';
      } else if (
        errStatus === 401 ||
        errStatus === 403 ||
        msg.includes('Settings > Secrets') ||
        msg.includes('API key') ||
        msg.includes('API_KEY_INVALID') ||
        msg.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
        msg.includes('permission denied')
      ) {
        const queryLower = text.trim().toLowerCase();
        const isTodayQuery = queryLower.includes('today') || queryLower.includes('do now') || queryLower.includes('workout') || queryLower.includes('ride') || queryLower.includes('training') || queryLower.includes('plan');

        let planSnippet = '';
        const now = new Date();
        const todayLocalStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const todaySuggestionPrimary = suggestion?.date === todayLocalStr ? suggestion.primary : null;
        const todayWorkout = todaySuggestionPrimary || (weeklyBriefing?.days && weeklyBriefing.days[0]);
        if (isTodayQuery && todayWorkout) {
          const title = (todayWorkout as any).title || (todayWorkout as any).focus || 'Aerobic Ride';
          const dur = (todayWorkout as any).duration_minutes || (todayWorkout as any).duration_target || 60;
          const intensity = todayWorkout.intensity || 'Medium';
          const tss = (todayWorkout as any).tss || (todayWorkout as any).load_target || 50;
          const desc = (todayWorkout as any).description || (todayWorkout as any).why || 'Steady endurance riding.';

          planSnippet = `### Today's Scheduled Session\n` +
            `**${title}** (${dur} min · ${intensity} Intensity · ~${tss} TSS)\n` +
            `${desc}\n\n` +
            `*(Tip: You can also tap the workout card on your Dashboard or calendar to view step-by-step interval targets and push them to Intervals.icu.)*\n\n`;
        }

        targetTextRef.current = `${planSnippet}### Gemini API Key Setup Required\n` +
          `The Gemini API key currently configured for this project in AI Studio is invalid or expired.\n\n` +
          `**How to fix this in Google AI Studio:**\n` +
          `1. In the AI Studio navigation bar (outside the preview frame), click **Settings**.\n` +
          `2. Go to **Secrets**.\n` +
          `3. Under **GEMINI_API_KEY**, select or enter a valid Gemini API key from your Google account.\n` +
          `4. Once saved, waTTson will immediately reconnect for dynamic coaching adjustments!`;
      } else {
        targetTextRef.current = 'I apologize, but I encountered a momentary connection interruption. Please ask your question again or clarify.';
      }
      isStreamCompleteRef.current = true;
    } finally {
      clearTimeout(safetyTimeout);
      abortControllerRef.current = null;
    }
  };

  const handleCopyMessage = (text: string, idx: number) => {
    const clean = text.replace(/\[(?:UPDATE_PLAN|ADD_WORKOUT):[^\]]*\]/gi, '').trim();
    navigator.clipboard.writeText(clean).then(() => {
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 2000);
    });
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setChatInput(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(120, Math.max(40, e.target.scrollHeight))}px`;
  };

  const latestReadiness = suggestion?.readiness_score ?? stats.readiness;
  const formValue = typeof stats.form === 'number' ? stats.form : null;
  const ctlValue = typeof stats.ctl === 'number' ? Math.round(stats.ctl) : null;
  const atlValue = typeof stats.atl === 'number' ? Math.round(stats.atl) : null;

  return (
    <div className="h-full bg-transparent overflow-hidden flex relative font-sans max-w-full">
      {/* Main Chat Column */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
        <div className="flex-1 min-h-0 relative flex flex-col">
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 md:px-6 pt-3 md:pt-5 pb-2 custom-scrollbar selection:bg-emerald-500/25"
          >
            {messages.length === 0 ? (
              <EmptyState
                onTopicClick={handleSendMessage}
                topics={QUICK_TOPICS}
                trainingMode={trainingMode}
              />
            ) : (
              <div className="min-h-full flex flex-col justify-end max-w-2xl lg:max-w-3xl mx-auto w-full">
                <div className="flex flex-col gap-3">
                  {messages.map((msg, idx) => (
                    <ChatMessageItem
                      key={`${idx}-${msg.timestamp}`}
                      msg={msg}
                      idx={idx}
                      isLatest={idx === messages.length - 1}
                      isChatLoading={isChatLoading}
                      onCopy={handleCopyMessage}
                      copiedIdx={copiedIdx}
                    />
                  ))}
                </div>
                <div ref={chatEndRef} className="h-1 shrink-0" />
              </div>
            )}
          </div>

          {/* Floating Scroll-to-Latest Button */}
          <AnimatePresence>
            {showScrollBottomBtn && messages.length > 0 && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 8, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.92 }}
                transition={{ duration: 0.15 }}
                onClick={() => {
                  setIsNearBottom(true);
                  isNearBottomRef.current = true;
                  scrollToBottom(true);
                }}
                aria-label="Scroll to latest message"
                className="absolute bottom-3 right-4 md:right-6 z-20 w-11 h-11 rounded-full bg-[#0f141e]/95 hover:bg-[#161c29] border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.5)] text-slate-200 hover:text-white flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              >
                <ChevronDown size={18} />
              </motion.button>
            )}
          </AnimatePresence>
        </div>

        {/* Docked Input & Quick Actions Bar */}
        <div
          className={`flex-none px-3.5 md:px-6 pt-2 bg-[#06090f]/95 backdrop-blur-xl border-t border-white/[0.06] z-20 flex flex-col gap-2 transition-[padding] duration-150 ${
            isKeyboardOpen
              ? 'pb-[max(0.625rem,env(safe-area-inset-bottom,0px))] md:pb-4'
              : 'pb-[calc(4.35rem+env(safe-area-inset-bottom,0px)*0.45)] md:pb-4'
          }`}
        >
          <PlanConfirmationChips
            messages={messages}
            isChatLoading={isChatLoading}
            onSendMessage={handleSendMessage}
          />

          {/* Optional Quick Topics Strip */}
          <AnimatePresence>
            {showQuickTopics && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.15 }}
                className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar max-w-3xl lg:max-w-4xl mx-auto w-full pb-0.5"
              >
                {QUICK_TOPICS.map((topic) => (
                  <button
                    key={topic.label}
                    type="button"
                    onClick={() => handleSendMessage(topic.query)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] hover:border-emerald-500/30 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer"
                  >
                    <span className="text-emerald-400">{topic.icon}</span>
                    <span>{topic.label}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Unified Composer Shell */}
          <div className="max-w-3xl lg:max-w-4xl mx-auto w-full flex items-end gap-1.5 bg-white/[0.04] border border-white/[0.09] focus-within:border-emerald-500/40 focus-within:bg-white/[0.055] rounded-2xl p-1.5 transition-colors">
            <button
              type="button"
              onClick={() => setShowQuickTopics(prev => !prev)}
              disabled={isChatLoading}
              aria-label={showQuickTopics ? 'Hide quick prompts' : 'Show quick prompts'}
              aria-expanded={showQuickTopics}
              className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:opacity-40 ${
                showQuickTopics
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.05]'
              }`}
              title="Quick prompts"
            >
              <Sparkles size={16} />
            </button>

            <textarea
              ref={chatInputRef}
              value={chatInput}
              onChange={handleInputChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (chatInput.trim() && !isChatLoading) handleSendMessage(chatInput);
                }
              }}
              placeholder="Message waTTson..."
              rows={1}
              disabled={isChatLoading}
              className="flex-1 bg-transparent border-0 px-1.5 py-2 text-[15px] leading-snug text-white placeholder-slate-500 focus:outline-none font-normal resize-none min-h-[40px] max-h-[120px] disabled:opacity-50"
            />

            {isChatLoading ? (
              <button
                type="button"
                onClick={handleStopGenerating}
                aria-label="Stop generating"
                className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/25 text-rose-400 transition-all active:scale-95 shrink-0 cursor-pointer"
                title="Stop"
              >
                <Square size={15} className="fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (chatInput.trim() && !isChatLoading) handleSendMessage(chatInput);
                }}
                disabled={!chatInput.trim() || isChatLoading}
                aria-label="Send message"
                className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-white/[0.05] disabled:text-slate-600 text-slate-950 transition-all active:scale-95 shrink-0 cursor-pointer disabled:cursor-default"
                title="Send"
              >
                <ArrowUp size={18} className="stroke-[2.5]" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Desktop Athlete Context Rail */}
      <aside className="hidden xl:flex xl:w-80 shrink-0 flex-col border-l border-white/[0.06] bg-[#06090f]/45 p-5 overflow-y-auto custom-scrollbar space-y-4">
        <div className="space-y-1">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Athlete Context</span>
          <p className="text-xs text-slate-400">Live telemetry shared with waTTson</p>
        </div>

        {/* Live Schedule */}
        <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Schedule</span>
            <span className="text-[11px] font-semibold text-emerald-400">{chatContextSummary.dayLabel}</span>
          </div>
          <div className="space-y-2 text-xs">
            <div>
              <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Today</span>
              <p className="text-slate-200 font-medium leading-snug mt-0.5">{chatContextSummary.todayText}</p>
            </div>
            <div className="pt-2 border-t border-white/[0.05]">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Tomorrow</span>
              <p className="text-slate-300 font-normal leading-snug mt-0.5">{chatContextSummary.tomorrowText}</p>
            </div>
          </div>
        </div>

        {/* Performance Metrics */}
        <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.06] space-y-2.5">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Metrics</span>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
              <span className="text-[10px] text-slate-500 block">FTP</span>
              <span className="text-sm font-bold text-white font-mono tabular-nums">
                {ftp ? `${ftp}W` : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
              <span className="text-[10px] text-slate-500 block">Readiness</span>
              <span className="text-sm font-bold text-emerald-400 font-mono tabular-nums">
                {latestReadiness
                  ? `${latestReadiness > 10 ? Math.round(latestReadiness / 10) : Math.round(latestReadiness)}/10`
                  : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
              <span className="text-[10px] text-slate-500 block">Form (TSB)</span>
              <span className={`text-sm font-bold font-mono tabular-nums ${
                formValue === null ? 'text-slate-300' : formValue >= 5 ? 'text-emerald-400' : formValue < -25 ? 'text-rose-400' : formValue < -10 ? 'text-amber-400' : 'text-slate-200'
              }`}>
                {formValue !== null ? (formValue > 0 ? `+${formValue}` : formValue) : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
              <span className="text-[10px] text-slate-500 block">7D Load</span>
              <span className="text-sm font-bold text-amber-400 font-mono tabular-nums">
                {stats.total7DayLoad ?? 0} TSS
              </span>
            </div>
            {(ctlValue !== null || atlValue !== null) && (
              <>
                <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                  <span className="text-[10px] text-slate-500 block">Fitness (CTL)</span>
                  <span className="text-sm font-bold text-sky-400 font-mono tabular-nums">
                    {ctlValue ?? '—'}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                  <span className="text-[10px] text-slate-500 block">Fatigue (ATL)</span>
                  <span className="text-sm font-bold text-rose-400 font-mono tabular-nums">
                    {atlValue ?? '—'}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Active Goal */}
        {userGoal && (
          <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.06] space-y-1.5">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Primary Goal</span>
            <p className="text-xs text-slate-200 font-medium leading-relaxed">
              {userGoal.replace(/^[\s"'|\\]+|[\s"'|\\]+$/g, '').replace(/\\"/g, '"').trim()}
            </p>
          </div>
        )}

        {/* Quick Coach Prompts */}
        <div className="space-y-2">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Quick Prompts</span>
          <div className="space-y-1.5">
            {QUICK_TOPICS.map((topic) => (
              <button
                key={topic.label}
                type="button"
                disabled={isChatLoading}
                onClick={() => handleSendMessage(topic.query)}
                className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-white/[0.025] hover:bg-white/[0.06] border border-white/[0.07] hover:border-emerald-500/30 text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-emerald-400 shrink-0">{topic.icon}</span>
                  <span className="text-xs font-medium text-slate-200 truncate">{topic.label}</span>
                </div>
                <ChevronRight size={14} className="text-slate-500 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};

/**
 * Empty State - Intro with Quick Topics
 */
const EmptyState: React.FC<{
  onTopicClick: (q: string) => void;
  topics: ReturnType<typeof getQuickTopics>;
  trainingMode?: TrainingMode;
}> = ({ onTopicClick, topics, trainingMode = 'cycling' }) => (
  <motion.div
    initial={{ opacity: 0, y: 12 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, scale: 0.98 }}
    transition={{ duration: 0.18 }}
    className="min-h-full flex flex-col items-center justify-center text-center px-3 max-w-lg mx-auto py-6"
  >
    <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-emerald-400 mb-3.5">
      <Bot size={24} />
    </div>

    <h3 className="text-lg font-bold text-white tracking-tight mb-1.5">
      Ask waTTson
    </h3>
    <p className="text-[13px] text-slate-400 leading-relaxed mb-6 max-w-sm">
      {trainingMode === 'cycling'
        ? 'Your cycling coach. Ask about today’s workout, readiness, power trends, or plan adjustments.'
        : 'Your endurance coach. Ask about today’s session, load trends, readiness, or plan adjustments.'}
    </p>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
      {topics.map((topic, i) => (
        <motion.button
          key={topic.label}
          type="button"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 + i * 0.04 }}
          onClick={() => onTopicClick(topic.query)}
          className="min-h-[60px] p-3.5 rounded-2xl bg-white/[0.025] hover:bg-white/[0.05] border border-white/[0.07] hover:border-emerald-500/30 text-left transition-all group flex items-center justify-between gap-3 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/15 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
              {topic.icon}
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-white leading-tight">{topic.label}</p>
              <p className="text-[11px] text-slate-400 leading-snug line-clamp-2 mt-0.5">
                {topic.query}
              </p>
            </div>
          </div>
          <ChevronRight size={15} className="text-slate-600 group-hover:text-emerald-400 transition-colors shrink-0" />
        </motion.button>
      ))}
    </div>
  </motion.div>
);

/**
 * Individual Message Item
 */
const ChatMessageItem: React.FC<{
  msg: ChatMessage;
  idx: number;
  isLatest: boolean;
  isChatLoading: boolean;
  onCopy: (t: string, i: number) => void;
  copiedIdx: number | null;
}> = ({ msg, idx, isLatest, isChatLoading, onCopy, copiedIdx }) => {
  const isUser = msg.role === 'user';
  const isCurrentlyStreaming = isLatest && !isUser && isChatLoading;

  // Parse directives
  let cleanText = msg.text;
  let addWorkoutFound: string | null = null;
  const addMatch = cleanText.match(/\[ADD_WORKOUT:\s*([^\]]+)\]/i);
  if (addMatch) {
    addWorkoutFound = addMatch[1].trim();
    cleanText = cleanText.replace(/\[ADD_WORKOUT:\s*[^\]]+\]/gi, '').trim();
  }

  let directiveFound: string | null = null;
  const dirMatch = cleanText.match(/\[UPDATE_PLAN:\s*([^\]]+)\]/);
  if (dirMatch) {
    if (!addWorkoutFound) {
      directiveFound = dirMatch[1].trim();
    }
    cleanText = cleanText.replace(/\[UPDATE_PLAN:\s*[^\]]+\]/g, '').trim();
  }

  const parts = cleanText.split('*System:');
  const mainBody = parts[0].trim();
  const systemNote = parts[1] ? parts[1].replace(/\*/g, '').trim() : null;
  const timeLabel = formatMessageTime(msg.timestamp);

  if (isUser) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16 }}
        className="flex justify-end w-full"
      >
        <div className="flex flex-col items-end max-w-[84%] sm:max-w-[75%]">
          <div className="px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-emerald-500/12 border border-emerald-500/20 text-slate-50 text-[13px] leading-relaxed break-words">
            {mainBody}
          </div>
          {(timeLabel || msg.source === 'telegram') && (
            <span className="text-[10px] text-slate-500 mt-1 px-1 tabular-nums flex items-center gap-1">
              {msg.source === 'telegram' && <span className="text-sky-400/90 font-medium">Telegram</span>}
              {msg.source === 'telegram' && timeLabel && <span aria-hidden="true">·</span>}
              {timeLabel && <span>{timeLabel}</span>}
            </span>
          )}
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      className="flex justify-start w-full"
    >
      <div className="flex flex-col items-start max-w-[94%] sm:max-w-[85%] w-full">
        <div className="w-full rounded-2xl rounded-tl-sm bg-white/[0.03] border border-white/[0.07] px-4 py-3 text-slate-200">
          {/* Card Header: Unboxed author + timestamp + touch-accessible Copy action */}
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-white/[0.05]">
            <div className="flex items-center gap-1.5 text-[11px] min-w-0">
              <Bot size={13} className="text-emerald-400 shrink-0" />
              <span className="font-semibold text-white tracking-tight">waTTson</span>
              {msg.source === 'telegram' && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-sky-400/90 font-medium">Telegram</span>
                </>
              )}
              {timeLabel && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-slate-500 tabular-nums">{timeLabel}</span>
                </>
              )}
            </div>

            {mainBody && !isCurrentlyStreaming && (
              <button
                type="button"
                onClick={() => onCopy(mainBody, idx)}
                aria-label="Copy response"
                className="min-h-[32px] px-2 -mr-1.5 -my-1 rounded-lg text-[11px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center gap-1 transition-colors active:scale-95 cursor-pointer shrink-0"
              >
                {copiedIdx === idx ? (
                  <>
                    <Check size={12} className="text-emerald-400" />
                    <span className="text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} />
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Thinking state */}
          {!mainBody && isCurrentlyStreaming ? (
            <div className="flex items-center gap-2.5 py-1">
              <div className="flex gap-1">
                <div className="w-1.5 h-1.5 bg-emerald-400/70 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <div className="w-1.5 h-1.5 bg-emerald-400/70 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <div className="w-1.5 h-1.5 bg-emerald-400/70 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
              <span className="text-xs text-slate-400 font-medium">Analyzing training data...</span>
            </div>
          ) : mainBody ? (
            <div className="text-[13px] leading-[1.6] break-words overflow-hidden">
              <FormattedCoachText text={mainBody} isStreaming={isCurrentlyStreaming} />
            </div>
          ) : !directiveFound && !addWorkoutFound && !systemNote ? (
            <p className="text-[13px] text-slate-400 italic leading-relaxed">
              Response could not be displayed. Please try asking again.
            </p>
          ) : null}

          {/* Directive Confirmation */}
          {directiveFound && (
            <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-start gap-2.5">
              <CheckCircle2 size={15} className="text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">
                  Plan Engine Update
                </p>
                <p className="text-xs text-slate-200 font-medium leading-snug mt-0.5">
                  {directiveFound}
                </p>
              </div>
            </div>
          )}

          {addWorkoutFound && (
            <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-start gap-2.5">
              <CheckCircle2 size={15} className={`shrink-0 mt-0.5 ${msg.intervalsSyncStatus === 'error' ? 'text-amber-400' : 'text-emerald-400'}`} />
              <div className="min-w-0 flex-1">
                <p className={`text-[10px] font-bold uppercase tracking-wider ${msg.intervalsSyncStatus === 'error' ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {msg.intervalsSyncStatus === 'synced' ? 'Training History & Intervals.icu Updated' : 'Training History Updated'}
                </p>
                <p className="text-xs text-slate-200 font-medium leading-snug mt-0.5">
                  Added gym workout to training history ({addWorkoutFound})
                </p>
                {msg.intervalsSyncStatus === 'syncing' && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Pushing completed workout to Intervals.icu...
                  </p>
                )}
                {msg.intervalsSyncStatus === 'synced' && (
                  <p className="text-[11px] text-emerald-300/90 mt-1">
                    Logged as a completed activity on Intervals.icu.
                  </p>
                )}
                {msg.intervalsSyncStatus === 'error' && (
                  <p className="text-[11px] text-amber-300/90 mt-1">
                    Saved locally. {msg.intervalsSyncError || 'Could not push to Intervals.icu.'}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* System Note */}
          {systemNote && (
            <div className="mt-2.5 pt-2.5 border-t border-white/[0.05] flex items-center gap-1.5 text-[11px] text-slate-400">
              <Check size={12} className="text-emerald-400 shrink-0" />
              <span>{systemNote}</span>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
};

/**
 * Plan Confirmation Logic
 */
const PlanConfirmationChips: React.FC<{
  messages: ChatMessage[];
  isChatLoading: boolean;
  onSendMessage: (t: string) => void;
}> = ({ messages, isChatLoading, onSendMessage }) => {
  if (isChatLoading || messages.length === 0) return null;
  const lastMsg = messages[messages.length - 1];
  if (lastMsg.role !== 'model' || !lastMsg.text) return null;
  const t = lastMsg.text.toLowerCase();

  const isAsking = (
    t.includes('update your training plan') ||
    t.includes('update the training plan') ||
    t.includes('update your plan') ||
    t.includes('like me to update') ||
    t.includes('confirm this change') ||
    t.includes('apply this change') ||
    t.includes('like me to apply')
  ) && t.includes('?');

  if (!isAsking) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-center gap-2 max-w-3xl lg:max-w-4xl mx-auto w-full"
    >
      <button
        type="button"
        onClick={() => onSendMessage('Yes, please update my training plan with this change.')}
        className="flex-1 min-h-[44px] py-2 px-3.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
      >
        <Check size={14} className="stroke-[2.5]" />
        <span>Yes, Update Plan</span>
      </button>
      <button
        type="button"
        onClick={() => onSendMessage('No, keep my current training plan.')}
        className="flex-1 min-h-[44px] py-2 px-3.5 bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-slate-300 font-medium text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
      >
        <X size={14} />
        <span>Keep Current</span>
      </button>
    </motion.div>
  );
};

/**
 * Formatted Text Component
 */
const FormattedCoachText: React.FC<{ text: string; isStreaming?: boolean }> = ({ text, isStreaming }) => {
  const blocks = useMemo(() => {
    if (!text) return [];
    return text.split('\n');
  }, [text]);

  const renderLine = (lineText: string) => {
    const parts = lineText.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        const inner = part.slice(2, -2);
        return (
          <strong key={i} className="font-semibold text-white">
            {highlightMetrics(inner)}
          </strong>
        );
      }
      return <React.Fragment key={i}>{highlightMetrics(part)}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-1.5">
      {blocks.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1.5" />;

        // Headers
        if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
          const content = trimmed.replace(/^#+\s*/, '');
          return (
            <div key={idx} className="pt-1.5 pb-0.5">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                {content}
              </span>
            </div>
          );
        }

        // Bullets
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-0.5 py-0.5">
              <span className="text-emerald-400/80 select-none mt-[1px]" aria-hidden="true">•</span>
              <div className="flex-1 text-slate-200 leading-relaxed">{renderLine(trimmed.slice(2))}</div>
            </div>
          );
        }

        // Numbers
        const numMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5 py-0.5">
              <span className="text-[11px] font-mono font-semibold text-slate-400 shrink-0 mt-[2px] w-4 text-right tabular-nums">
                {numMatch[1]}.
              </span>
              <div className="flex-1 text-slate-200 leading-relaxed">{renderLine(numMatch[2])}</div>
            </div>
          );
        }

        return (
          <p key={idx} className="text-slate-200 leading-relaxed font-normal">
            {renderLine(line)}
            {isStreaming && idx === blocks.length - 1 && (
              <span className="inline-block w-0.5 h-3.5 bg-emerald-400 ml-1 align-middle animate-pulse" />
            )}
          </p>
        );
      })}
    </div>
  );
};

const highlightMetrics = (content: string) => {
  const pattern = /(\b\d{2,4}\s*(?:W|watts|bpm|rpm|min|km|m)\b|\b(?:Zone\s*[1-7]|Z[1-7]|Sweet\s*Spot|VO2\s*Max|Threshold|FTP|IF|TSS)\b)/gi;
  const segments = content.split(pattern);
  return segments.map((seg, idx) => {
    if (seg.match(pattern)) {
      const isPowerOrZone = /W|watts|FTP|Zone|Z\d|TSS|VO2|Threshold|Sweet\s*Spot/i.test(seg);
      return (
        <span
          key={idx}
          className={`font-mono font-semibold tabular-nums ${
            isPowerOrZone ? 'text-emerald-300' : 'text-white'
          }`}
        >
          {seg}
        </span>
      );
    }
    return seg;
  });
};
