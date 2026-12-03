import React, { useState, useEffect } from "react";
import { Search, Bug, ThumbsUp, ThumbsDown, Check, CheckCheck, Trash2, Pin, MessageSquare } from "lucide-react";
import { db, auth } from "../services/firebase";
import { collection, query, orderBy, onSnapshot, doc, updateDoc, deleteDoc, collectionGroup, getDocs } from "firebase/firestore";

export default function DeveloperBugDashboard() {
  const [reports, setReports] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [replyText, setReplyText] = useState("");
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.currentUser) {
      setIsLoading(false);
      return;
    }
    // We use collectionGroup to fetch all bug_reports from all users
    const q = query(collectionGroup(db, 'bug_reports'), orderBy('createdTimestamp', 'desc'));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data: any[] = [];
      snapshot.forEach((doc) => {
        data.push({ id: doc.id, ref: doc.ref, ...doc.data() });
      });
      setReports(data);
      setIsLoading(false);
    }, (error) => {
        console.warn("Failed to fetch bug reports:", error);
        setIsLoading(false);
    });

    return () => unsubscribe();
  }, [auth.currentUser]);

  const handleStatusChange = async (report: any, newStatus: string) => {
     try {
        await updateDoc(report.ref, { status: newStatus });
     } catch(e) {
        console.warn(e);
     }
  };

  const handleDelete = async (report: any) => {
     if (confirmDeleteId !== report.id) {
       setConfirmDeleteId(report.id);
       return;
     }
     try {
         await deleteDoc(report.ref);
         setConfirmDeleteId(null);
     } catch(e) {
         console.warn(e);
     }
  };

  const handleReply = async (report: any) => {
      if (!replyText.trim() || !auth.currentUser) return;
      try {
          await updateDoc(report.ref, { 
              status: "replied",
              reply: {
                 text: replyText,
                 developerName: auth.currentUser.displayName || "Admin",
                 timestamp: Date.now()
              }
          });
          setReplyText("");
          setReplyingTo(null);
      } catch(e) {
          console.warn(e);
      }
  };

  const filteredReports = reports.filter(r => 
    r.reportText?.toLowerCase().includes(search.toLowerCase()) || 
    r.userName?.toLowerCase().includes(search.toLowerCase()) ||
    r.userId?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex-1 flex flex-col h-full bg-premium-dark overflow-hidden">
      <div className="p-4 border-b border-premium-border/50 bg-premium-surface/30 shrink-0">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-premium-text-dim" />
          <input 
            type="text"
            placeholder="Search bug reports..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-premium-dark border border-premium-border rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-premium-text-dim focus:outline-none focus:border-purple-500/50 transition-colors"
          />
        </div>
      </div>
      
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
         {isLoading ? (
            <div className="flex items-center justify-center h-full text-premium-text-dim">Loading bug reports...</div>
         ) : filteredReports.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-premium-text-dim gap-3">
               <Bug className="w-10 h-10 opacity-50" />
               <p>No bug reports found.</p>
            </div>
         ) : (
            filteredReports.map((report) => (
               <div key={report.id} className="bg-premium-surface border border-premium-border rounded-2xl p-5 shadow-lg">
                  <div className="flex items-start justify-between mb-4">
                     <div className="flex items-center gap-3">
                         <div className="w-10 h-10 rounded-full bg-purple-500/20 flex items-center justify-center text-purple-400 font-bold border border-purple-500/30">
                            #{report.reportNumber}
                         </div>
                         <div>
                            <h4 className="font-bold text-white">{report.userName}</h4>
                            <p className="text-[11px] text-premium-text-dim font-mono">{report.userId}</p>
                         </div>
                     </div>
                     <div className="flex items-center gap-2">
                        <span className={`px-2 py-1 rounded text-xs font-bold uppercase tracking-wider ${
                           report.status === 'sent' ? 'bg-gray-500/20 text-gray-400' :
                           report.status === 'viewed' ? 'bg-blue-500/20 text-blue-400' :
                           report.status === 'replied' ? 'bg-purple-500/20 text-purple-400' :
                           report.status === 'fixed' ? 'bg-green-500/20 text-green-400' :
                           'bg-gray-500/20 text-gray-400'
                        }`}>
                           {report.status}
                        </span>
                     </div>
                  </div>
                  
                  <div className="mb-4">
                     <p className="text-sm text-gray-200 bg-premium-dark p-4 rounded-xl border border-premium-border">
                        {report.reportText}
                     </p>
                  </div>
                  
                  {report.screenshot && (
                     <div className="mb-4">
                        <p className="text-xs text-premium-text-dim mb-2 uppercase tracking-wider font-semibold">Screenshot</p>
                        <img src={report.screenshot} alt="Screenshot" className="max-h-48 rounded-xl border border-premium-border object-contain" />
                     </div>
                  )}
                  
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] text-premium-text-dim mb-6 bg-premium-dark p-3 rounded-xl border border-premium-border/50">
                     <div><span className="font-semibold text-white/50">App Version:</span> {report.appVersion}</div>
                     <div><span className="font-semibold text-white/50">Platform:</span> {report.platform}</div>
                     <div><span className="font-semibold text-white/50">Device:</span> {report.device}</div>
                     <div><span className="font-semibold text-white/50">Browser:</span> {report.browserApp}</div>
                     <div><span className="font-semibold text-white/50">Model:</span> {report.model}</div>
                     <div><span className="font-semibold text-white/50">Android:</span> {report.androidVersion}</div>
                     <div><span className="font-semibold text-white/50">Date:</span> {report.date} {report.time}</div>
                     <div><span className="font-semibold text-white/50">Language:</span> {report.language}</div>
                  </div>

                  {report.reply && (
                     <div className="mb-4 p-4 bg-purple-500/10 border border-purple-500/20 rounded-xl">
                        <p className="text-xs text-purple-400 font-bold mb-2 uppercase tracking-wider">↳ Replied by {report.reply.developerName}</p>
                        <p className="text-sm text-gray-200">{report.reply.text}</p>
                     </div>
                  )}
                  
                  {replyingTo === report.id ? (
                     <div className="mt-4 flex flex-col gap-3 p-4 bg-premium-dark rounded-xl border border-premium-border">
                        <textarea 
                           className="w-full bg-premium-surface text-white p-3 rounded-xl border border-premium-border focus:border-purple-500 focus:outline-none resize-none h-24 text-sm placeholder:text-premium-text-dim"
                           placeholder="Type your official reply here (supports markdown)..."
                           value={replyText}
                           onChange={e => setReplyText(e.target.value)}
                        />
                        <div className="flex items-center justify-end gap-2">
                           <button onClick={() => setReplyingTo(null)} className="px-4 py-2 rounded-xl text-sm font-medium text-premium-text-dim hover:text-white transition-colors">Cancel</button>
                           <button onClick={() => handleReply(report)} className="px-4 py-2 rounded-xl text-sm font-medium bg-purple-600 hover:bg-purple-500 text-white transition-colors">Send Reply</button>
                        </div>
                     </div>
                  ) : (
                     <div className="flex flex-wrap items-center gap-2 border-t border-premium-border/50 pt-4">
                        <button onClick={() => handleStatusChange(report, 'viewed')} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-premium-dark border border-premium-border hover:bg-blue-500/20 hover:text-blue-400 hover:border-blue-500/30 transition-all text-premium-text-dim">
                           <Check className="w-3.5 h-3.5" /> Mark Viewed
                        </button>
                        <button onClick={() => setReplyingTo(report.id)} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-premium-dark border border-premium-border hover:bg-purple-500/20 hover:text-purple-400 hover:border-purple-500/30 transition-all text-premium-text-dim">
                           <MessageSquare className="w-3.5 h-3.5" /> Reply
                        </button>
                        <button onClick={() => handleStatusChange(report, 'fixed')} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-premium-dark border border-premium-border hover:bg-green-500/20 hover:text-green-400 hover:border-green-500/30 transition-all text-premium-text-dim">
                           <CheckCheck className="w-3.5 h-3.5" /> Mark Fixed
                        </button>
                        
                        <div className="flex-1" />
                        
                        {confirmDeleteId === report.id ? (
                          <div className="flex items-center gap-2">
                            <button onClick={() => handleDelete(report)} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-all">
                              Confirm Delete
                            </button>
                            <button onClick={() => setConfirmDeleteId(null)} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-premium-dark border border-premium-border text-premium-text-dim hover:text-white transition-all">
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button onClick={() => handleDelete(report)} className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-premium-dark border border-premium-border hover:bg-red-500/20 hover:text-red-400 hover:border-red-500/30 transition-all text-premium-text-dim">
                             <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        )}
                     </div>
                  )}
               </div>
            ))
         )}
      </div>
    </div>
  );
}
