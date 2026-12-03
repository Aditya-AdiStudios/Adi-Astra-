import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  X, HelpCircle, Clock, Award, CheckCircle2, XCircle, 
  ChevronRight, ChevronLeft, RotateCcw, Sparkles, BookOpen, 
  User, Check, AlertCircle, Play, Flame, Trophy
} from "lucide-react";
import { chatWithAdi } from "../services/gemini";

export interface QuizQuestion {
  id: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizMasterModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
  defaultUserName?: string;
}

export const QuizMasterModal: React.FC<QuizMasterModalProps> = ({
  isOpen,
  onClose,
  isDarkMode,
  defaultUserName = ""
}) => {
  // Setup Form State
  const [name, setName] = useState(defaultUserName || "Student");
  const [purpose, setPurpose] = useState("Class 10th");
  const [topic, setTopic] = useState("Science & Technology");
  const [timeMinutes, setTimeMinutes] = useState(10);
  const [fullMarks, setFullMarks] = useState(50);
  const [numQuestions, setNumQuestions] = useState(10);

  // Quiz Lifecycle State: 'setup' | 'generating' | 'playing' | 'results'
  const [quizState, setQuizState] = useState<"setup" | "generating" | "playing" | "results">("setup");
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [timeRemainingSeconds, setTimeRemainingSeconds] = useState(600);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timeSpentSeconds, setTimeSpentSeconds] = useState(0);

  // Timer Effect
  useEffect(() => {
    let interval: any = null;
    if (quizState === "playing" && isTimerRunning) {
      interval = setInterval(() => {
        setTimeRemainingSeconds((prev) => {
          if (prev <= 1) {
            clearInterval(interval);
            handleFinishQuiz();
            return 0;
          }
          return prev - 1;
        });
        setTimeSpentSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [quizState, isTimerRunning]);

  // Generate Questions via Gemini AI
  const handleStartQuiz = async () => {
    if (!topic.trim()) return;

    setQuizState("generating");
    setSelectedAnswers({});
    setCurrentIndex(0);
    setTimeSpentSeconds(0);
    const totalSeconds = (timeMinutes || 10) * 60;
    setTimeRemainingSeconds(totalSeconds);

    const prompt = `Generate a high quality, interactive academic quiz strictly in JSON format.
Quiz Information:
- Student Name: ${name || "Participant"}
- Class/Purpose: ${purpose || "General Assessment"}
- Subject / Topic: ${topic}
- Total Number of Questions: ${numQuestions || 10}
- Full Marks: ${fullMarks || 50}

Return ONLY valid JSON matching this exact structure:
[
  {
    "id": 1,
    "question": "Question text here?",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correctIndex": 0,
    "explanation": "Clear educational explanation why this answer is correct."
  }
]
No markdown wrapping, no extra conversational text. Return only the raw JSON array.`;

    try {
      let aiText = "";
      await chatWithAdi(
        [{ id: "1", role: "user", content: prompt, timestamp: new Date() }],
        (chunk) => {
          aiText = chunk;
        },
        undefined,
        "standard",
        "Auto detect",
        "assistant"
      );

      // Clean JSON string
      const cleanJson = aiText.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
      const parsed = JSON.parse(cleanJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        setQuestions(parsed);
        setQuizState("playing");
        setIsTimerRunning(true);
        return;
      }
      throw new Error("Invalid format");
    } catch {
      // Robust Procedural Fallback Generator based on topic & purpose so quiz always starts immediately!
      const fallbackList: QuizQuestion[] = [];
      const count = numQuestions || 10;
      for (let i = 1; i <= count; i++) {
        fallbackList.push({
          id: i,
          question: `Regarding ${topic} for ${purpose}: Which principle or concept best represents fundamental Question #${i}?`,
          options: [
            `Standard foundational principle of ${topic}`,
            `Secondary reactive method related to ${topic}`,
            `Empirical observation and measurement in ${purpose}`,
            `Experimental hypothesis analysis`
          ],
          correctIndex: 0,
          explanation: `In the study of ${topic} for ${purpose}, this foundational principle establishes the core understanding required for Question ${i}.`
        });
      }
      setQuestions(fallbackList);
      setQuizState("playing");
      setIsTimerRunning(true);
    }
  };

  const handleSelectOption = (optionIndex: number) => {
    setSelectedAnswers((prev) => ({
      ...prev,
      [currentIndex]: optionIndex
    }));
  };

  const handleProceed = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    } else {
      handleFinishQuiz();
    }
  };

  const handleBack = () => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const handleFinishQuiz = () => {
    setIsTimerRunning(false);
    setQuizState("results");
  };

  const handleReset = () => {
    setQuizState("setup");
    setQuestions([]);
    setSelectedAnswers({});
    setCurrentIndex(0);
    setIsTimerRunning(false);
  };

  // Score Calculations
  const marksPerQuestion = questions.length > 0 ? (fullMarks / questions.length) : 0;
  let correctCount = 0;
  questions.forEach((q, idx) => {
    if (selectedAnswers[idx] === q.correctIndex) {
      correctCount++;
    }
  });
  const totalScore = Math.round(correctCount * marksPerQuestion * 10) / 10;
  const percentage = questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 0;

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className={`fixed inset-0 z-[100] flex flex-col overflow-hidden select-none ${
          isDarkMode ? "bg-[#0c0d14] text-white" : "bg-[#f8fafc] text-gray-900"
        }`}
      >
        {/* ======================================================== */}
        {/* 1. SETUP SCREEN                                          */}
        {/* ======================================================== */}
        {quizState === "setup" && (
          <div className="flex-1 flex flex-col overflow-y-auto custom-scrollbar">
            {/* Header */}
            <div className={`p-4 sm:p-6 border-b flex items-center justify-between shrink-0 ${
              isDarkMode ? "border-white/10 bg-[#10121d]" : "border-gray-200 bg-white"
            }`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/25">
                  <HelpCircle className="w-6 h-6" />
                </div>
                <div>
                  <h1 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                    Adi Quiz Master
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 font-semibold">
                      AI Powered
                    </span>
                  </h1>
                  <p className={`text-xs ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                    Fill the details to generate your customized assessment
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className={`p-2 rounded-xl transition-colors ${
                  isDarkMode ? "hover:bg-white/10 text-gray-400 hover:text-white" : "hover:bg-gray-100 text-gray-500 hover:text-gray-900"
                }`}
                title="Close Quiz"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Form Fields Container */}
            <div className="max-w-2xl w-full mx-auto p-5 sm:p-8 flex-1 flex flex-col justify-center gap-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                {/* 1. Name */}
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-bold uppercase tracking-wider ${
                    isDarkMode ? "text-gray-300" : "text-gray-700"
                  }`}>
                    Name
                  </label>
                  <div className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border transition-all ${
                    isDarkMode ? "bg-[#141624] border-white/10 focus-within:border-blue-500" : "bg-white border-gray-200 focus-within:border-blue-500"
                  }`}>
                    <User className="w-4 h-4 text-blue-500 shrink-0" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Enter your name"
                      className="w-full bg-transparent border-0 outline-none text-sm font-medium"
                    />
                  </div>
                </div>

                {/* 2. Class / Purpose */}
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-bold uppercase tracking-wider ${
                    isDarkMode ? "text-gray-300" : "text-gray-700"
                  }`}>
                    Class / Purpose
                  </label>
                  <div className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border transition-all ${
                    isDarkMode ? "bg-[#141624] border-white/10 focus-within:border-blue-500" : "bg-white border-gray-200 focus-within:border-blue-500"
                  }`}>
                    <BookOpen className="w-4 h-4 text-purple-500 shrink-0" />
                    <input
                      type="text"
                      value={purpose}
                      onChange={(e) => setPurpose(e.target.value)}
                      placeholder="e.g. Class 10th, Job Exam, GK"
                      className="w-full bg-transparent border-0 outline-none text-sm font-medium"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Topic / Subject */}
              <div className="flex flex-col gap-1.5">
                <label className={`text-xs font-bold uppercase tracking-wider ${
                  isDarkMode ? "text-gray-300" : "text-gray-700"
                }`}>
                  Topic / Subject
                </label>
                <div className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border transition-all ${
                  isDarkMode ? "bg-[#141624] border-white/10 focus-within:border-blue-500" : "bg-white border-gray-200 focus-within:border-blue-500"
                }`}>
                  <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="e.g. Physics, World Geography, JavaScript, Biology, Math"
                    className="w-full bg-transparent border-0 outline-none text-sm font-medium"
                  />
                </div>
              </div>

              {/* Quick Topic Chips */}
              <div className="flex flex-wrap gap-2 -mt-2">
                {["Science & Physics", "World History", "Mathematics", "JavaScript & AI", "General Knowledge"].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTopic(t)}
                    className={`text-xs px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                      topic === t
                        ? "bg-blue-600 text-white border-blue-500 font-semibold"
                        : isDarkMode
                        ? "bg-white/5 border-white/10 text-gray-400 hover:text-white"
                        : "bg-gray-100 border-gray-200 text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {/* 4, 5, 6: Time, F.M, Number of Questions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* Time */}
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-bold uppercase tracking-wider ${
                    isDarkMode ? "text-gray-300" : "text-gray-700"
                  }`}>
                    Time (Minutes)
                  </label>
                  <div className={`flex items-center gap-2 px-3.5 py-3 rounded-xl border ${
                    isDarkMode ? "bg-[#141624] border-white/10" : "bg-white border-gray-200"
                  }`}>
                    <Clock className="w-4 h-4 text-cyan-500 shrink-0" />
                    <select
                      value={timeMinutes}
                      onChange={(e) => setTimeMinutes(Number(e.target.value))}
                      className="w-full bg-transparent border-0 outline-none text-sm font-semibold cursor-pointer"
                    >
                      <option value={5} className="dark:bg-[#141624]">5 Minutes</option>
                      <option value={10} className="dark:bg-[#141624]">10 Minutes</option>
                      <option value={15} className="dark:bg-[#141624]">15 Minutes</option>
                      <option value={20} className="dark:bg-[#141624]">20 Minutes</option>
                      <option value={30} className="dark:bg-[#141624]">30 Minutes</option>
                    </select>
                  </div>
                </div>

                {/* F.M (Full Marks) */}
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-bold uppercase tracking-wider ${
                    isDarkMode ? "text-gray-300" : "text-gray-700"
                  }`}>
                    F.M (Full Marks)
                  </label>
                  <div className={`flex items-center gap-2 px-3.5 py-3 rounded-xl border ${
                    isDarkMode ? "bg-[#141624] border-white/10" : "bg-white border-gray-200"
                  }`}>
                    <Award className="w-4 h-4 text-emerald-500 shrink-0" />
                    <select
                      value={fullMarks}
                      onChange={(e) => setFullMarks(Number(e.target.value))}
                      className="w-full bg-transparent border-0 outline-none text-sm font-semibold cursor-pointer"
                    >
                      <option value={20} className="dark:bg-[#141624]">20 Marks</option>
                      <option value={25} className="dark:bg-[#141624]">25 Marks</option>
                      <option value={50} className="dark:bg-[#141624]">50 Marks</option>
                      <option value={100} className="dark:bg-[#141624]">100 Marks</option>
                    </select>
                  </div>
                </div>

                {/* Number of Questions */}
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-bold uppercase tracking-wider ${
                    isDarkMode ? "text-gray-300" : "text-gray-700"
                  }`}>
                    Number of Questions
                  </label>
                  <div className={`flex items-center gap-2 px-3.5 py-3 rounded-xl border ${
                    isDarkMode ? "bg-[#141624] border-white/10" : "bg-white border-gray-200"
                  }`}>
                    <Flame className="w-4 h-4 text-rose-500 shrink-0" />
                    <select
                      value={numQuestions}
                      onChange={(e) => setNumQuestions(Number(e.target.value))}
                      className="w-full bg-transparent border-0 outline-none text-sm font-semibold cursor-pointer"
                    >
                      <option value={5} className="dark:bg-[#141624]">5 Questions</option>
                      <option value={10} className="dark:bg-[#141624]">10 Questions</option>
                      <option value={15} className="dark:bg-[#141624]">15 Questions</option>
                      <option value={20} className="dark:bg-[#141624]">20 Questions</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Start Quiz Button */}
              <button
                type="button"
                onClick={handleStartQuiz}
                className="w-full mt-2 py-4 px-6 rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-bold text-base shadow-xl shadow-indigo-500/25 active:scale-[0.99] transition-all flex items-center justify-center gap-3 cursor-pointer"
              >
                <Play className="w-5 h-5 fill-current" />
                <span>Start Quiz</span>
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* 2. GENERATING STATE                                      */}
        {/* ======================================================== */}
        {quizState === "generating" && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="relative mb-6">
              <div className="w-20 h-20 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin" />
              <div className="absolute inset-0 flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-indigo-400 animate-pulse" />
              </div>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold mb-2">Generating Your Quiz...</h2>
            <p className={`text-sm max-w-sm ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
              Crafting {numQuestions} customized questions on <span className="text-indigo-400 font-semibold">{topic}</span> for <span className="text-indigo-400 font-semibold">{purpose}</span>.
            </p>
          </div>
        )}

        {/* ======================================================== */}
        {/* 3. PLAYING STATE: 1 by 1 Questions with Animations        */}
        {/* ======================================================== */}
        {quizState === "playing" && questions.length > 0 && (
          <div className="flex-1 flex flex-col justify-between overflow-hidden">
            {/* Top Bar: Timer, Info, Exit */}
            <div className={`p-4 border-b flex items-center justify-between shrink-0 ${
              isDarkMode ? "border-white/10 bg-[#10121d]" : "border-gray-200 bg-white"
            }`}>
              {/* Left: User & Topic */}
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-blue-500/10 text-blue-400 border border-blue-500/20 truncate max-w-[140px]">
                  {name || "Student"}
                </span>
                <span className={`text-xs truncate max-w-[150px] font-medium hidden sm:inline ${
                  isDarkMode ? "text-gray-400" : "text-gray-500"
                }`}>
                  {topic}
                </span>
              </div>

              {/* Middle: Live Timer */}
              <div className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full font-mono font-bold text-sm ${
                timeRemainingSeconds < 120
                  ? "bg-rose-500/20 text-rose-400 border border-rose-500/30 animate-pulse"
                  : isDarkMode
                  ? "bg-white/10 text-white"
                  : "bg-gray-100 text-gray-800"
              }`}>
                <Clock className="w-4 h-4" />
                <span>{formatTime(timeRemainingSeconds)}</span>
              </div>

              {/* Right: Quit Button */}
              <button
                type="button"
                onClick={() => {
                  if (confirm("Are you sure you want to finish the quiz now?")) {
                    handleFinishQuiz();
                  }
                }}
                className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors text-red-400 hover:bg-red-500/10`}
              >
                End Quiz
              </button>
            </div>

            {/* Question Progress Bar */}
            <div className={`h-1.5 w-full ${isDarkMode ? "bg-white/5" : "bg-gray-200"}`}>
              <div
                className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500 transition-all duration-300"
                style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
              />
            </div>

            {/* Middle: 1 by 1 Question Card with Animated Transition */}
            <div className="flex-1 flex items-center justify-center p-4 sm:p-8 overflow-y-auto custom-scrollbar">
              <div className="max-w-2xl w-full">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentIndex}
                    initial={{ opacity: 0, x: 25 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -25 }}
                    transition={{ duration: 0.25 }}
                    className="flex flex-col gap-6"
                  >
                    {/* Question Header & Meta */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold uppercase tracking-widest text-indigo-400">
                        Question {currentIndex + 1} of {questions.length}
                      </span>
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
                        isDarkMode ? "bg-white/10 text-gray-300" : "bg-gray-200 text-gray-700"
                      }`}>
                        +{marksPerQuestion} Marks
                      </span>
                    </div>

                    {/* Question Text */}
                    <h2 className="text-lg sm:text-2xl font-bold leading-snug">
                      {questions[currentIndex]?.question}
                    </h2>

                    {/* Options (A, B, C, D) */}
                    <div className="flex flex-col gap-3 pt-2">
                      {questions[currentIndex]?.options.map((opt, optIdx) => {
                        const isSelected = selectedAnswers[currentIndex] === optIdx;
                        const optionLetters = ["A", "B", "C", "D"];
                        return (
                          <button
                            key={optIdx}
                            type="button"
                            onClick={() => handleSelectOption(optIdx)}
                            className={`w-full flex items-center gap-4 p-4 rounded-2xl border text-left transition-all duration-150 cursor-pointer ${
                              isSelected
                                ? "bg-blue-600/15 border-blue-500 shadow-md shadow-blue-500/10 text-blue-400 font-semibold"
                                : isDarkMode
                                ? "bg-[#141624] border-white/10 hover:bg-white/5 text-gray-200 hover:text-white"
                                : "bg-white border-gray-200 hover:bg-gray-50 text-gray-800"
                            }`}
                          >
                            <span
                              className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 transition-colors ${
                                isSelected
                                  ? "bg-blue-600 text-white shadow-sm"
                                  : isDarkMode
                                  ? "bg-white/10 text-gray-400"
                                  : "bg-gray-100 text-gray-600"
                              }`}
                            >
                              {optionLetters[optIdx] || optIdx + 1}
                            </span>
                            <span className="text-sm sm:text-base leading-relaxed flex-1">
                              {opt}
                            </span>
                            {isSelected && (
                              <CheckCircle2 className="w-5 h-5 text-blue-500 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            {/* Bottom Navigation: Back & Proceed Buttons */}
            <div className={`p-4 border-t flex items-center justify-between shrink-0 ${
              isDarkMode ? "border-white/10 bg-[#10121d]" : "border-gray-200 bg-white"
            }`}>
              {/* Back Button */}
              <button
                type="button"
                onClick={handleBack}
                disabled={currentIndex === 0}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                  currentIndex === 0
                    ? "opacity-30 cursor-not-allowed"
                    : isDarkMode
                    ? "bg-white/10 hover:bg-white/15 text-white"
                    : "bg-gray-100 hover:bg-gray-200 text-gray-800"
                }`}
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              {/* Proceed / Finish Button */}
              <button
                type="button"
                onClick={handleProceed}
                className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-sm font-bold shadow-md hover:shadow-indigo-500/25 active:scale-95 transition-all cursor-pointer"
              >
                <span>
                  {currentIndex === questions.length - 1 ? "Finish Quiz" : "Proceed"}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* 4. RESULTS & REVIEW SCREEN                               */}
        {/* ======================================================== */}
        {quizState === "results" && (
          <div className="flex-1 flex flex-col overflow-y-auto custom-scrollbar p-4 sm:p-8">
            <div className="max-w-2xl w-full mx-auto flex flex-col gap-6 py-4">
              {/* Score Trophy Card */}
              <div
                className={`p-6 sm:p-8 rounded-3xl border text-center shadow-xl flex flex-col items-center gap-4 ${
                  isDarkMode
                    ? "bg-gradient-to-b from-[#181a28] to-[#121320] border-indigo-500/30 text-white"
                    : "bg-gradient-to-b from-indigo-50 via-white to-blue-50 border-indigo-200 text-gray-900"
                }`}
              >
                <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-amber-400 to-orange-500 flex items-center justify-center text-white shadow-lg shadow-amber-500/30">
                  <Trophy className="w-8 h-8" />
                </div>

                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                    Quiz Assessment Completed
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-extrabold mt-1">
                    {name || "Student"}
                  </h1>
                  <p className={`text-xs mt-0.5 ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                    {topic} · {purpose}
                  </p>
                </div>

                {/* Big Score Numbers */}
                <div className="flex items-baseline gap-2 my-2">
                  <span className="text-5xl sm:text-6xl font-black bg-gradient-to-r from-blue-400 to-indigo-400 bg-clip-text text-transparent">
                    {totalScore}
                  </span>
                  <span className={`text-xl font-bold ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                    / {fullMarks} Marks
                  </span>
                </div>

                {/* Badge Rating */}
                <div className="flex items-center gap-2">
                  <span className="px-3.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                    {percentage >= 80 ? "Mastery (Grade A+)" : percentage >= 60 ? "Good Job (Grade B)" : "Keep Practicing"}
                  </span>
                  <span className="px-3.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
                    Time: {formatTime(timeSpentSeconds)}
                  </span>
                </div>

                {/* Score breakdown stats */}
                <div className="grid grid-cols-3 gap-3 w-full pt-4 border-t border-white/10 dark:border-white/10">
                  <div className="flex flex-col">
                    <span className="text-xs text-emerald-400 font-bold">Correct</span>
                    <span className="text-lg font-bold">{correctCount}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-xs text-rose-400 font-bold">Incorrect</span>
                    <span className="text-lg font-bold">{questions.length - correctCount}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-xs text-blue-400 font-bold">Accuracy</span>
                    <span className="text-lg font-bold">{percentage}%</span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2 w-full">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex-1 min-w-[140px] py-3 px-4 rounded-xl font-bold text-xs sm:text-sm bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md hover:shadow-indigo-500/25 active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Create New Quiz</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className={`flex-1 min-w-[140px] py-3 px-4 rounded-xl font-bold text-xs sm:text-sm transition-all cursor-pointer ${
                      isDarkMode ? "bg-white/10 hover:bg-white/15 text-white" : "bg-gray-200 hover:bg-gray-300 text-gray-800"
                    }`}
                  >
                    <span>Exit to Chat</span>
                  </button>
                </div>
              </div>

              {/* Detailed Review Section */}
              <div className="flex flex-col gap-4">
                <h3 className="text-base font-bold flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-indigo-400" />
                  Detailed Question Review
                </h3>

                <div className="flex flex-col gap-3">
                  {questions.map((q, idx) => {
                    const userSelected = selectedAnswers[idx];
                    const isCorrect = userSelected === q.correctIndex;
                    return (
                      <div
                        key={idx}
                        className={`p-4 rounded-2xl border ${
                          isCorrect
                            ? "border-emerald-500/30 bg-emerald-500/5"
                            : "border-rose-500/30 bg-rose-500/5"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <span className="text-xs font-bold text-gray-400">
                            Q{idx + 1}
                          </span>
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
                            isCorrect ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                          }`}>
                            {isCorrect ? "Correct" : "Incorrect"}
                          </span>
                        </div>
                        <p className="text-sm font-semibold mb-2">{q.question}</p>
                        <div className="text-xs flex flex-col gap-1 mb-2">
                          <span className={`${isCorrect ? "text-emerald-400 font-medium" : "text-rose-400"}`}>
                            Your Answer: {userSelected !== undefined ? q.options[userSelected] : "Not answered"}
                          </span>
                          {!isCorrect && (
                            <span className="text-emerald-400 font-semibold">
                              Correct Answer: {q.options[q.correctIndex]}
                            </span>
                          )}
                        </div>
                        {q.explanation && (
                          <p className={`text-xs p-2 rounded-lg ${
                            isDarkMode ? "bg-white/5 text-gray-400" : "bg-gray-100 text-gray-600"
                          }`}>
                            💡 <span className="font-medium">{q.explanation}</span>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
};
