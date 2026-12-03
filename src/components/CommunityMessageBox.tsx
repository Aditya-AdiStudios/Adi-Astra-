import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, Check } from "lucide-react";

import { setDoc, doc } from "firebase/firestore";
import { db } from "../services/firebase";

export default function CommunityMessageBox({ isOpen, onClose, userFrom, userTo }: { isOpen: boolean; onClose: () => void; userFrom?: any; userTo?: any }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [reward, setReward] = useState("");
  const [text1, setText1] = useState("From Adi Studios Community");
  const [text2, setText2] = useState("By Aditya");
  
  const [showThanks, setShowThanks] = useState(false);

  if (!isOpen) return null;

  const handleSend = async () => {
    if (!userTo?.uid) return;
    try {
        await setDoc(doc(db, "users", userTo.uid, "messages", "latest"), {
            title, body, reward, text1, text2, timestamp: Date.now(), isRead: false
        });
        setShowThanks(true);
        setTimeout(() => {
            setShowThanks(false);
            onClose();
            setTitle("");
            setBody("");
            setReward("");
        }, 2000);
    } catch (e) {
        console.warn("Failed to send message", e);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-lg bg-[#0f111a] border border-premium-border/50 rounded-2xl shadow-2xl overflow-hidden relative max-h-[90vh] flex flex-col"
      >
        <button 
            onClick={onClose}
            className="absolute top-4 right-4 p-2 bg-black/40 hover:bg-black/60 rounded-full transition-colors z-10"
        >
            <X className="w-5 h-5 text-white" />
        </button>

        <div className="p-6 md:p-8 flex flex-col gap-6 relative overflow-y-auto chat-scroll">
             <div className="text-center w-full">
                 <h2 className="text-xl md:text-2xl font-black bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 drop-shadow-sm mb-2 uppercase tracking-widest">Adi Studios Community</h2>
                 <p className="text-xs text-premium-text-dim border-b border-premium-border/50 pb-4">Send a broadcast message to {userTo?.displayName}</p>
             </div>

             <div className="space-y-4">
                 <div>
                    <input 
                        type="text" 
                        placeholder="Title (e.g., great message for you)" 
                        value={title} 
                        onChange={e => setTitle(e.target.value)} 
                        className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-3 text-white placeholder:text-premium-text-dim focus:outline-none focus:border-purple-500/50"
                    />
                 </div>
                 <div>
                    <textarea 
                        placeholder="Body (e.g., Hello there, as we have seen that you have used our ai best...)" 
                        rows={4}
                        value={body} 
                        onChange={e => setBody(e.target.value)} 
                        className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-3 text-white placeholder:text-premium-text-dim focus:outline-none focus:border-purple-500/50 resize-none"
                    />
                 </div>
                 <div>
                    <input 
                        type="text" 
                        placeholder="Reward (e.g., Congratulations you have switched to pro user)" 
                        value={reward} 
                        onChange={e => setReward(e.target.value)} 
                        className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-3 text-white placeholder:text-premium-text-dim focus:outline-none focus:border-purple-500/50 text-sm font-medium text-green-400"
                    />
                 </div>
                 
                 <div className="grid grid-cols-2 gap-4 pt-2 border-t border-premium-border/30">
                     <div>
                        <input 
                            type="text" 
                            placeholder="Text 1" 
                            value={text1} 
                            onChange={e => setText1(e.target.value)} 
                            className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-2.5 text-xs text-premium-text-dim focus:outline-none focus:border-blue-500/50"
                        />
                     </div>
                     <div>
                        <input 
                            type="text" 
                            placeholder="Text 2" 
                            value={text2} 
                            onChange={e => setText2(e.target.value)} 
                            className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-2.5 text-xs text-premium-text-dim focus:outline-none focus:border-pink-500/50"
                        />
                     </div>
                 </div>
             </div>

             <div className="flex flex-col pt-4 mt-2 border-t border-premium-border/20 gap-4">
                 <div>
                    <input 
                        type="text" 
                        placeholder="Write feedback/thanks to admin..." 
                        className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-3 text-sm text-white placeholder:text-premium-text-dim focus:outline-none focus:border-green-500/50"
                    />
                 </div>
                 <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-4 mt-2">
                     <button onClick={onClose} className="px-6 py-2.5 rounded-xl font-bold bg-premium-dark border border-premium-border hover:bg-premium-surface transition-colors flex items-center justify-center gap-2 text-premium-text">
                       OK
                     </button>
                     <div className="flex gap-4 items-center justify-between sm:justify-end">
                         <span className="font-black italic text-transparent bg-clip-text bg-gradient-to-r from-red-500 via-yellow-500 to-green-500 text-lg hidden sm:block">Thanks</span>
                         <button 
                            onClick={handleSend}
                            className="flex-1 sm:flex-none px-6 py-2.5 bg-gradient-to-r from-blue-600 via-purple-600 to-pink-600 rounded-xl text-white font-bold tracking-wide shadow-lg hover:shadow-xl transition-all hover:scale-[1.01] active:scale-[0.98]"
                         >
                             Send Message
                         </button>
                     </div>
                 </div>
             </div>
        </div>
      </motion.div>

      <AnimatePresence>
        {showThanks && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-10 left-1/2 -translate-x-1/2 bg-[#1a1a4a] text-white px-6 py-3 rounded-full shadow-lg border border-blue-500/30 z-[120] flex items-center gap-2 font-medium"
          >
            <Check className="w-5 h-5 text-green-400" />
            Message sent to {userTo?.displayName}!
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
