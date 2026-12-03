import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, Send } from "lucide-react";

export default function UserMessageModal({ message, onClose, onReply }: { message: any; onClose: () => void; onReply: (text: string) => void }) {
  const [feedback, setFeedback] = useState("");
  const [showReplyBox, setShowReplyBox] = useState(false);

  if (!message) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-lg bg-[#0f111a] border border-premium-border/50 rounded-2xl shadow-2xl overflow-hidden relative"
      >
        <button 
            onClick={onClose}
            className="absolute top-4 right-4 p-2 bg-black/40 hover:bg-black/60 rounded-full transition-colors z-10"
        >
            <X className="w-5 h-5 text-white" />
        </button>

        <div className="p-8 flex flex-col gap-6 relative">
             <div className="text-center w-full">
                 <h2 className="text-xl md:text-2xl font-black bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 drop-shadow-sm mb-2 uppercase tracking-widest">Adi Studios Community</h2>
                 <p className="text-sm font-bold text-white border-b border-premium-border/50 pb-4">{message.title}</p>
             </div>

             <div className="space-y-4">
                 <p className="text-white text-sm leading-relaxed">{message.body}</p>
                 
                 {message.reward && (
                    <div className="p-3 bg-green-500/10 border border-green-500/30 rounded-xl text-green-400 text-sm font-medium text-center">
                        {message.reward}
                    </div>
                 )}
                 
                 <div className="grid grid-cols-2 gap-4 pt-4 border-t border-premium-border/30">
                     <div className="text-xs text-gray-400 text-left">{message.text1}</div>
                     <div className="text-xs text-gray-400 text-right">{message.text2}</div>
                 </div>
             </div>

             <div className="flex flex-col pt-6 mt-2 border-t border-premium-border/20 gap-4">
                 <AnimatePresence>
                    {showReplyBox && (
                       <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                           <textarea 
                               placeholder="Write feedback/thanks to admin..." 
                               rows={3}
                               value={feedback}
                               onChange={e => setFeedback(e.target.value)}
                               className="w-full bg-premium-dark border border-premium-border rounded-xl px-4 py-3 text-sm text-white placeholder:text-gray-400 focus:outline-none focus:border-green-500/50 resize-none"
                           />
                       </motion.div>
                    )}
                 </AnimatePresence>

                 <div className="flex items-center justify-between mt-2">
                     <button onClick={onClose} className="px-6 py-2.5 rounded-xl font-bold bg-premium-dark border border-premium-border hover:bg-premium-surface transition-colors flex items-center gap-2 text-white">
                       OK
                     </button>
                     <div className="flex gap-4 items-center">
                         <span className="font-black italic text-transparent bg-clip-text bg-gradient-to-r from-red-500 via-yellow-500 to-green-500 text-lg">Thanks</span>
                         {!showReplyBox ? (
                             <button 
                                onClick={() => setShowReplyBox(true)}
                                className="px-6 py-2.5 bg-gradient-to-r from-blue-600 via-purple-600 to-pink-600 rounded-xl text-white font-bold tracking-wide shadow-lg hover:shadow-xl transition-all hover:scale-[1.01] active:scale-[0.98]"
                             >
                                 Send Message
                             </button>
                         ) : (
                             <button 
                                onClick={() => { onReply(feedback); onClose(); }}
                                className="px-6 py-2.5 bg-green-600 rounded-xl text-white font-bold tracking-wide shadow-lg hover:bg-green-500 transition-all flex items-center gap-2"
                             >
                                 <Send className="w-4 h-4" />
                                 Send
                             </button>
                         )}
                     </div>
                 </div>
             </div>
        </div>
      </motion.div>
    </div>
  );
}
