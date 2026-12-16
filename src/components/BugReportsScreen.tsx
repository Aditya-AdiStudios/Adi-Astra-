import React, { useState, useEffect, useRef } from "react";
import { 
  X, 
  MoreVertical, 
  Plus, 
  Mic, 
  Send, 
  Check, 
  CheckCheck, 
  Copy, 
  Trash2, 
  Edit2, 
  Image as ImageIcon,
  ChevronLeft,
  Sparkles
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { auth, db } from "../services/firebase";
import { collection, addDoc, onSnapshot, query, orderBy, deleteDoc, doc, updateDoc } from "firebase/firestore";
import { APP_FULL_VERSION } from "../utils/versionCheck";
import { RELEASE_METADATA } from "../shared/releaseInfo";

interface BugReportsScreenProps {
  isOpen: boolean;
  onClose: () => void;
}

interface BugReport {
  id: string;
  reportNumber: number;
  userName: string;
  userId: string;
  reportText: string;
  screenshot?: string;
  date: string;
  time: string;
  appVersion: string;
  platform: string;
  device: string;
  androidVersion: string;
  model: string;
  browserApp: string;
  language: string;
  status: "sent" | "viewed" | "replied" | "fixed" | "closed";
  createdTimestamp: number;
  reply?: {
     text: string;
     developerName: string;
     timestamp: number;
  }
}

export default function BugReportsScreen({ isOpen, onClose }: BugReportsScreenProps) {
  const [reportText, setReportText] = useState("");
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [showBottomSheet, setShowBottomSheet] = useState(false);
  const [reports, setReports] = useState<BugReport[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [cardMenuOpen, setCardMenuOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "sent" | "viewed" | "replied" | "closed">("all");
  const [activeReply, setActiveReply] = useState<BugReport | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage((prev) => (prev === msg ? null : prev)), 2500);
  };

  useEffect(() => {
    if (!isOpen || !auth.currentUser) return;
    
    const q = query(
      collection(db, "users", auth.currentUser.uid, "bug_reports"),
      orderBy("createdTimestamp", "desc")
    );
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data: BugReport[] = [];
      snapshot.forEach(doc => {
        data.push({ id: doc.id, ...doc.data() } as BugReport);
      });
      setReports(data);
    }, (error) => {
      console.warn("BugReportsScreen snapshot error:", error);
    });

    return () => unsubscribe();
  }, [isOpen]);

  const handleScreenshotFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showToast("Please select an image file.");
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setScreenshot(reader.result);
      }
      setShowBottomSheet(false);
    };
    reader.onerror = () => {
      showToast("Failed to load selected screenshot.");
      setShowBottomSheet(false);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSend = async () => {
    if ((!reportText.trim() && !screenshot) || !auth.currentUser) return;
    const now = new Date();
    
    const reportData = {
      reportNumber: reports.length > 0 ? Math.max(...reports.map(r => r.reportNumber)) + 1 : 1,
      userName: auth.currentUser.displayName || "Unknown User",
      userId: auth.currentUser.uid,
      reportText: reportText.trim() || "Screenshot attached",
      screenshot: screenshot,
      date: now.toLocaleDateString(),
      time: now.toLocaleTimeString(),
      appVersion: APP_FULL_VERSION || RELEASE_METADATA.fullVersion,
      releaseId: RELEASE_METADATA.releaseId,
      platform: navigator.platform,
      device: "Web",
      androidVersion: "N/A",
      model: navigator.userAgent,
      browserApp: "Web App",
      language: navigator.language,
      status: "sent",
      createdTimestamp: Date.now()
    };

    try {
      await addDoc(collection(db, "users", auth.currentUser.uid, "bug_reports"), reportData);
      setReportText("");
      setScreenshot(null);
      showToast("Bug report sent.");
    } catch (e) {
      console.warn(e);
      showToast("Failed to send bug report.");
    }
  };

  const handleDelete = async (id: string, skipConfirm = false) => {
    if (!skipConfirm && confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    if (auth.currentUser) {
       try {
          await deleteDoc(doc(db, "users", auth.currentUser.uid, "bug_reports", id));
          setConfirmDeleteId(null);
          setCardMenuOpen(null);
       } catch (e) { console.warn(e); }
    }
  };

  if (!isOpen) return null;

  const filteredReports = filter === "all" ? reports : reports.filter(r => r.status === filter);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-white">
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-gray-100 bg-white sticky top-0 z-10">
        <div className="flex items-center gap-3 text-purple-600 font-bold text-xl">
           <BugIcon />
           <span>Bug Reports</span>
        </div>
        <div className="flex items-center gap-2 relative">
           <button onClick={() => setHeaderMenuOpen(!headerMenuOpen)} className="p-2 text-gray-600 hover:bg-gray-100 rounded-full transition-colors"><MoreVertical className="w-5 h-5" /></button>
           
           <AnimatePresence>
             {headerMenuOpen && (
               <>
                 <div className="fixed inset-0 z-40" onClick={() => setHeaderMenuOpen(false)} />
                 <motion.div 
                   initial={{ opacity: 0, scale: 0.95, y: -10 }}
                   animate={{ opacity: 1, scale: 1, y: 0 }}
                   exit={{ opacity: 0, scale: 0.95, y: -10 }}
                   className="absolute right-12 top-2 z-50 w-56 bg-white border border-gray-100 shadow-xl rounded-2xl p-2"
                 >
                   <button className="w-full flex items-center gap-3 px-3 py-3 hover:bg-purple-50 hover:text-purple-600 rounded-xl transition-colors text-sm font-medium text-gray-700" onClick={() => setHeaderMenuOpen(false)}>
                      <UsersIcon /> Contact to Community
                   </button>
                   <button className="w-full flex items-center gap-3 px-3 py-3 hover:bg-purple-50 hover:text-purple-600 rounded-xl transition-colors text-sm font-medium text-gray-700" onClick={() => setHeaderMenuOpen(false)}>
                      <DevIcon /> Contact to Developer
                   </button>
                 </motion.div>
               </>
             )}
           </AnimatePresence>

           <button onClick={onClose} className="p-2 text-gray-600 hover:bg-gray-100 rounded-full transition-colors"><X className="w-5 h-5" /></button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 bg-white chat-scroll">
        
        {/* Editor Box */}
        <div className="relative border-2 border-blue-100 rounded-2xl overflow-hidden bg-white shadow-sm transition-all focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
          <textarea
             className="w-full p-4 h-32 resize-none focus:outline-none text-gray-800 bg-transparent placeholder:text-gray-400"
             placeholder="Describe your bug..."
             maxLength={2000}
             value={reportText}
             onChange={e => setReportText(e.target.value)}
          />
          
          <div className="flex items-center justify-between p-3">
             <button 
               onClick={() => setShowBottomSheet(true)}
               className="w-10 h-10 rounded-full border border-gray-200 flex items-center justify-center text-blue-600 hover:bg-blue-50 transition-colors"
             >
               <Plus className="w-5 h-5" />
             </button>
             
             <div className="flex items-center gap-3">
               <button 
                 className={`w-10 h-10 rounded-full border border-gray-200 flex items-center justify-center transition-colors ${isRecording ? 'text-red-500 bg-red-50 border-red-200 animate-pulse' : 'text-gray-500 hover:bg-gray-50'}`}
                 onClick={() => setIsRecording(!isRecording)}
               >
                 <Mic className="w-5 h-5" />
               </button>
               <button 
                 onClick={handleSend}
                 disabled={reportText.trim().length === 0 && !screenshot}
                 className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${(reportText.trim().length > 0 || screenshot) ? 'text-purple-600 bg-purple-50 border border-purple-200 hover:bg-purple-100' : 'text-gray-300 border border-gray-100 bg-gray-50'}`}
               >
                 <Send className="w-5 h-5 ml-0.5" />
               </button>
             </div>
          </div>
        </div>
        <div className="text-right text-xs text-gray-400 font-medium tracking-wide">
           {reportText.length} / 2,000
        </div>

        {screenshot && (
          <div className="relative inline-block border rounded-xl overflow-hidden">
             <img src={screenshot} alt="Screenshot preview" className="h-20 w-auto" />
             <button onClick={() => setScreenshot(null)} className="absolute top-1 right-1 p-1 bg-white/80 rounded-full"><X className="w-3 h-3 text-red-500" /></button>
          </div>
        )}

        {/* Histories Section */}
        <div className="pt-4">
          <div className="flex items-center justify-between mb-4">
             <div className="flex items-center gap-2">
               <img src="/spark-logo.svg" alt="" className="w-5 h-5 object-contain shrink-0" />
               <h3 className="text-lg font-bold text-purple-800">Histories</h3>
             </div>
             
             <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                {["all", "sent", "viewed", "replied", "closed"].map((f) => (
                   <button 
                     key={f} 
                     onClick={() => setFilter(f as any)}
                     className={`px-3 py-1 rounded-full text-xs font-semibold capitalize whitespace-nowrap transition-colors border ${filter === f ? 'bg-purple-100 text-purple-700 border-purple-200' : 'bg-transparent text-gray-500 border-gray-200 hover:bg-gray-50'}`}
                   >
                      {f}
                   </button>
                ))}
             </div>
          </div>
          
          <div className="space-y-4">
             <AnimatePresence>
                {filteredReports.map((report, rIdx) => (
                   <motion.div 
                     initial={{ opacity: 0, y: 10 }}
                     animate={{ opacity: 1, y: 0 }}
                     exit={{ opacity: 0, scale: 0.95 }}
                     key={`report-${report.id || report.reportNumber}-${rIdx}`} 
                     className="bg-gray-50/50 border border-gray-100 rounded-2xl p-4 flex gap-4 transition-all"
                   >
                      <div className="w-10 h-10 shrink-0 bg-purple-50 text-purple-700 font-bold rounded-xl flex items-center justify-center border border-purple-100">
                         {report.reportNumber}.
                      </div>
                      
                      <div className="flex-1 min-w-0">
                         <p className="text-gray-800 text-sm leading-relaxed mb-2 break-words">
                           {report.reportText}
                         </p>
                         
                         {(report.status === "replied" || report.status === "fixed") && report.reply && (
                           <button onClick={() => setActiveReply(report)} className="flex items-center gap-2 text-blue-600 text-sm font-medium mt-3 hover:underline">
                              ↳ Replied by Adi Studios Community ↗
                           </button>
                         )}
                      </div>
                      
                      <div className="flex flex-col items-end justify-between shrink-0 h-full relative">
                         <div className="flex items-center gap-3">
                           {report.status === "sent" ? (
                             <Check className="w-5 h-5 text-gray-400" />
                           ) : report.status === "viewed" ? (
                             <CheckCheck className="w-5 h-5 text-blue-500" />
                           ) : report.status === "replied" || report.status === "fixed" ? (
                             <div className="flex items-center gap-1 text-purple-600">
                               <Sparkles className="w-4 h-4" />
                               <CheckCheck className="w-5 h-5" />
                             </div>
                           ) : (
                             <Check className="w-5 h-5 text-gray-400" />
                           )}
                           
                           <button onClick={() => {
                             navigator.clipboard.writeText(`Bug ID: ${report.id}\nDate: ${report.date}\nStatus: ${report.status}\n\n${report.reportText}`);
                             showToast("Copied bug report!");
                           }} className="text-gray-400 hover:text-gray-700 transition-colors">
                             <Copy className="w-4 h-4" />
                           </button>
                           
                           <button onClick={() => setCardMenuOpen(cardMenuOpen === report.id ? null : report.id)} className="text-gray-400 hover:text-gray-700 transition-colors">
                             <MoreVertical className="w-5 h-5" />
                           </button>
                           
                           <AnimatePresence>
                             {cardMenuOpen === report.id && (
                               <>
                                 <div className="fixed inset-0 z-40" onClick={() => setCardMenuOpen(null)} />
                                 <motion.div 
                                   initial={{ opacity: 0, scale: 0.95 }}
                                   animate={{ opacity: 1, scale: 1 }}
                                   exit={{ opacity: 0, scale: 0.95 }}
                                   className="absolute right-0 top-6 z-50 w-36 bg-white border border-gray-100 shadow-lg rounded-xl p-1"
                                 >
                                   {report.status === "sent" && (
                                     <button className="w-full flex items-center gap-2 px-3 py-2 hover:bg-gray-50 rounded-lg text-sm text-gray-700 transition-colors" onClick={() => {
                                        setReportText(report.reportText);
                                        handleDelete(report.id, true);
                                     }}>
                                        <Edit2 className="w-4 h-4" /> Edit
                                     </button>
                                   )}
                                   {confirmDeleteId === report.id ? (
                                     <div className="flex items-center gap-1 px-2 py-1">
                                       <button className="flex-1 px-2 py-1 bg-red-600 text-white rounded-md text-xs font-semibold" onClick={() => handleDelete(report.id, true)}>
                                         Confirm
                                       </button>
                                       <button className="px-2 py-1 bg-gray-100 text-gray-700 rounded-md text-xs font-semibold" onClick={() => setConfirmDeleteId(null)}>
                                         Cancel
                                       </button>
                                     </div>
                                   ) : (
                                     <button className="w-full flex items-center gap-2 px-3 py-2 hover:bg-red-50 text-red-600 rounded-lg text-sm transition-colors" onClick={() => handleDelete(report.id)}>
                                        <Trash2 className="w-4 h-4" /> Delete
                                     </button>
                                   )}
                                 </motion.div>
                               </>
                             )}
                           </AnimatePresence>
                         </div>
                      </div>
                   </motion.div>
                ))}
             </AnimatePresence>
          </div>
        </div>
      </div>
      
      {/* Hidden gallery image picker for Upload a Screenshot */}
      <input
        ref={screenshotInputRef}
        type="file"
        accept="image/*"
        onChange={handleScreenshotFileChange}
        className="hidden"
      />

      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[150] px-4 py-2 rounded-full bg-gray-900 text-white text-xs font-medium shadow-lg"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Sheet */}
      <AnimatePresence>
        {showBottomSheet && (
          <div className="fixed inset-0 z-[110] flex flex-col justify-end">
            <div className="absolute inset-0 bg-black/20" onClick={() => setShowBottomSheet(false)} />
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              className="relative bg-white rounded-t-3xl p-6 shadow-2xl"
            >
              <div className="w-12 h-1.5 bg-gray-200 rounded-full mx-auto mb-6" />
              <button 
                type="button"
                onClick={() => screenshotInputRef.current?.click()}
                className="w-full flex items-center gap-4 p-4 hover:bg-gray-50 rounded-2xl transition-colors cursor-pointer"
              >
                 <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                    <ImageIcon className="w-6 h-6" />
                 </div>
                 <div className="text-left">
                    <h4 className="font-semibold text-gray-800">Upload a Screenshot</h4>
                    <p className="text-sm text-gray-500">Select a screenshot from your device gallery</p>
                 </div>
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* Active Reply Modal */}
      <AnimatePresence>
        {activeReply && activeReply.reply && (
          <div className="fixed inset-0 z-[120] flex flex-col bg-white">
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <div className="flex items-center gap-3 text-purple-600 font-bold text-lg">
                <button onClick={() => setActiveReply(null)} className="p-2 hover:bg-purple-50 rounded-full transition-colors -ml-2">
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <span>Community Reply</span>
              </div>
              <button onClick={() => {
                 navigator.clipboard.writeText(`Reply from ${activeReply.reply?.developerName} on ${new Date(activeReply.reply?.timestamp || 0).toLocaleDateString()}:\n${activeReply.reply?.text}\n\nOriginal Bug:\n${activeReply.reportText}`);
                 showToast("Copied reply!");
              }} className="p-2 text-gray-600 hover:bg-gray-100 rounded-full transition-colors">
                <Copy className="w-5 h-5" />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 bg-gray-50 chat-scroll">
               <div className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-3">Original Bug</h4>
                  <p className="text-gray-700 text-sm leading-relaxed">{activeReply.reportText}</p>
               </div>
               
               <div className="flex justify-center">
                  <div className="w-0.5 h-6 bg-gray-200" />
               </div>
               
               <div className="bg-white border-2 border-purple-100 rounded-2xl p-5 shadow-md shadow-purple-500/5 relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-purple-400 to-pink-500" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-purple-600 mb-3 flex items-center gap-2">
                     <Sparkles className="w-4 h-4" /> Official Community Reply
                  </h4>
                  <p className="text-gray-800 text-[15px] leading-relaxed whitespace-pre-wrap">{activeReply.reply.text}</p>
                  
                  <div className="mt-6 pt-4 border-t border-gray-100 grid grid-cols-2 gap-4">
                     <div>
                        <p className="text-[10px] uppercase text-gray-400 font-bold mb-1">Reply Date</p>
                        <p className="text-sm text-gray-700 font-medium">{new Date(activeReply.reply.timestamp).toLocaleDateString()}</p>
                     </div>
                     <div>
                        <p className="text-[10px] uppercase text-gray-400 font-bold mb-1">Developer Name</p>
                        <p className="text-sm text-gray-700 font-medium">{activeReply.reply.developerName}</p>
                     </div>
                     <div>
                        <p className="text-[10px] uppercase text-gray-400 font-bold mb-1">Status</p>
                        <p className="text-sm text-purple-600 font-bold capitalize">{activeReply.status}</p>
                     </div>
                  </div>
               </div>
            </div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function UsersIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
}

function DevIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/></svg>
}

function BugIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m8 2 1.88 1.88"/>
      <path d="M14.12 3.88 16 2"/>
      <path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/>
      <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/>
      <path d="M12 20v-9"/>
      <path d="M6.53 9C4.6 8.8 3 7.1 3 5"/>
      <path d="M6 13H2"/>
      <path d="M3 21c0-2.1 1.7-3.9 3.8-4"/>
      <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/>
      <path d="M22 13h-4"/>
      <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>
    </svg>
  );
}
