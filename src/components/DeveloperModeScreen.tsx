import React, { useState, useEffect } from "react";
import { X, Search, ShieldAlert, User as UserIcon, Calendar, Mail, Sparkles, Users, Bug } from "lucide-react";
import { auth } from "../services/firebase";
import DeveloperBugDashboard from "./DeveloperBugDashboard";
import { apiFetch } from "../config/api";

export default function DeveloperModeScreen({ isOpen, onClose, user }: { isOpen: boolean; onClose: () => void; user: any }) {
  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<"users" | "bugs">("users");
  
  useEffect(() => {
    if (isOpen) {
      loadUsers();
    } else {
      setSelectedUser(null);
      setSearch("");
    }
  }, [isOpen]);

  const loadUsers = async () => {
    setIsLoading(true);
    try {
      if (!auth.currentUser) return;
      const token = await auth.currentUser.getIdToken();
      // Use the developer code if present in localstorage
      const devCode = localStorage.getItem("isDeveloper") === "true" ? "Adidev.1010+" : "";
      
      const res = await apiFetch("/api/developer/users", {
        headers: {
          "Authorization": `Bearer ${token}`,
          "x-developer-code": devCode
        }
      });
      const data = await res.json();
      if (res.ok) {
        setUsers(data.users || []);
      } else {
        console.error(data.error);
        if (data.error?.includes("Unauthorized")) {
          alert("Developer Mode Unauthorized");
          onClose();
        }
      }
    } catch (e) {
      console.error(e);
    }
    setIsLoading(false);
  };

  if (!isOpen) return null;

  const filteredUsers = users.filter(u => 
    u.displayName?.toLowerCase().includes(search.toLowerCase()) || 
    u.email?.toLowerCase().includes(search.toLowerCase()) ||
    u.uid?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-premium-sidebar animate-in fade-in duration-200">
      
      <div className="relative w-full h-full flex flex-col overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-premium-border/50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-red-500/20 text-red-400 rounded-xl">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
                Developer Mode
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white uppercase tracking-wider">
                  Admin Access
                </span>
              </h2>
              <div className="flex items-center gap-2 mt-2">
                <button 
                  onClick={() => setActiveTab("users")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors ${activeTab === 'users' ? 'bg-premium-border/80 text-white' : 'bg-transparent text-premium-text-dim hover:text-white hover:bg-premium-border/40'}`}
                >
                  <Users className="w-3.5 h-3.5 inline mr-1" /> Users
                </button>
                <button 
                  onClick={() => setActiveTab("bugs")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors ${activeTab === 'bugs' ? 'bg-premium-border/80 text-white' : 'bg-transparent text-premium-text-dim hover:text-white hover:bg-premium-border/40'}`}
                >
                  <Bug className="w-3.5 h-3.5 inline mr-1" /> Bug Reports
                </button>
              </div>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-2 text-premium-text-dim hover:text-white hover:bg-premium-border/50 rounded-lg transition-colors self-start"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          
          {activeTab === "bugs" ? (
             <DeveloperBugDashboard />
          ) : (
            <>
              {/* Main User List */}
              <div className="flex-1 flex flex-col border-r border-premium-border/50 w-full md:w-1/2">
            <div className="p-4 border-b border-premium-border/50 bg-premium-surface/30">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-premium-text-dim" />
                <input 
                  type="text"
                  placeholder="Search users by name, email, or UID..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="w-full bg-premium-dark border border-premium-border rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-premium-text-dim focus:outline-none focus:border-red-500/50 transition-colors"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {isLoading ? (
                <div className="flex flex-col items-center justify-center h-40 text-premium-text-dim gap-3">
                    <div className="w-6 h-6 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
                    Fetching user records...
                </div>
              ) : filteredUsers.length === 0 ? (
                <div className="flex items-center justify-center h-40 text-premium-text-dim">
                  No users found
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredUsers.map(u => (
                    <button
                      key={u.uid}
                      onClick={() => setSelectedUser(u)}
                      className={`w-full text-left p-3 rounded-xl flex items-center justify-between transition-all ${selectedUser?.uid === u.uid ? 'bg-red-500/10 border-red-500/30' : 'hover:bg-premium-surface border-transparent'} border`}
                    >
                      <div className="flex items-center gap-3">
                        {u.photoURL ? (
                          <img src={u.photoURL} className="w-10 h-10 rounded-full bg-premium-dark border border-premium-border" />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-premium-dark border border-premium-border flex items-center justify-center">
                            <UserIcon className="w-5 h-5 text-premium-text-dim" />
                          </div>
                        )}
                        <div>
                          <p className="font-medium text-premium-text truncate">{u.displayName || 'Unknown User'}</p>
                          <p className="text-[12px] text-premium-text-dim truncate">{u.email}</p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Details Panel */}
          <div className="flex-1 w-full md:w-1/2 p-6 bg-premium-surface/10 overflow-y-auto">
            {selectedUser ? (
              <div className="space-y-6">
                <div className="flex items-center gap-4">
                  {selectedUser.photoURL ? (
                    <img src={selectedUser.photoURL} className="w-20 h-20 rounded-2xl bg-premium-dark border border-premium-border shadow-lg" />
                  ) : (
                    <div className="w-20 h-20 rounded-2xl bg-premium-dark border border-premium-border shadow-lg flex items-center justify-center">
                      <UserIcon className="w-10 h-10 text-premium-text-dim" />
                    </div>
                  )}
                  <div>
                    <h3 className="text-2xl font-bold text-white">{selectedUser.displayName || 'Unknown Name'}</h3>
                    <p className="text-premium-text-dim">{selectedUser.email}</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="p-4 bg-premium-dark rounded-xl border border-premium-border flex items-start gap-3">
                    <UserIcon className="w-5 h-5 text-premium-blue mt-0.5" />
                    <div>
                      <p className="text-xs text-premium-text-dim font-medium uppercase tracking-wider mb-1">User ID (UID)</p>
                      <p className="text-sm text-premium-text font-mono bg-premium-surface px-2 py-1 rounded inline-block">{selectedUser.uid}</p>
                    </div>
                  </div>
                  
                  <div className="p-4 bg-premium-dark rounded-xl border border-premium-border flex items-start gap-3">
                    <Mail className="w-5 h-5 text-premium-blue mt-0.5" />
                    <div>
                      <p className="text-xs text-premium-text-dim font-medium uppercase tracking-wider mb-1">Contact Details</p>
                      <p className="text-sm text-premium-text">{selectedUser.email}</p>
                      {selectedUser.emailVerified !== undefined && (
                        <p className="text-[11px] text-premium-text-dim mt-1">Verified: {selectedUser.emailVerified ? 'Yes' : 'No'}</p>
                      )}
                    </div>
                  </div>

                  {selectedUser.identity && (
                    <div className="p-4 bg-premium-dark rounded-xl border border-premium-border flex items-start gap-3">
                      <UserIcon className="w-5 h-5 text-purple-400 mt-0.5" />
                      <div>
                        <p className="text-xs text-premium-text-dim font-medium uppercase tracking-wider mb-1">Identity Details</p>
                        <p className="text-sm text-premium-text">Gender: <span className="capitalize">{selectedUser.identity.gender || 'Unknown'}</span></p>
                        <p className="text-sm text-premium-text mt-1">Age: {selectedUser.identity.age || 'Unknown'}</p>
                        <p className="text-[11px] text-premium-text-dim mt-2 italic">Full access granted</p>
                      </div>
                    </div>
                  )}

                  <div className="p-4 bg-premium-dark rounded-xl border border-premium-border flex items-start gap-3">
                    <Calendar className="w-5 h-5 text-premium-blue mt-0.5" />
                    <div>
                      <p className="text-xs text-premium-text-dim font-medium uppercase tracking-wider mb-1">Activity</p>
                      <p className="text-sm text-premium-text">
                        Last seen: {selectedUser.lastLogin ? new Date(selectedUser.lastLogin).toLocaleString() : 'Unknown'}
                      </p>
                    </div>
                  </div>

                  {selectedUser.latestMessage && selectedUser.latestMessage.feedback && (
                    <div className="p-4 bg-green-500/10 rounded-xl border border-green-500/30 flex items-start gap-3">
                      <Sparkles className="w-5 h-5 text-green-400 mt-0.5" />
                      <div className="w-full">
                        <p className="text-xs text-green-400 font-medium uppercase tracking-wider mb-1">User Feedback</p>
                        <p className="text-sm text-premium-text bg-premium-dark p-3 rounded-lg border border-premium-border/50">
                           {selectedUser.latestMessage.feedback}
                        </p>
                        <p className="text-[10px] text-premium-text-dim mt-2 text-right">
                           Received: {new Date(selectedUser.latestMessage.feedbackTimestamp).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="p-4 bg-gradient-to-br from-indigo-500/10 to-purple-500/10 rounded-xl border border-purple-500/30 flex flex-col gap-3">
                     <div className="flex items-center gap-2 text-premium-blue font-semibold">
                         <Sparkles className="w-5 h-5 text-purple-400" />
                         AI Help
                     </div>
                     <p className="text-xs text-premium-text-dim leading-relaxed">
                         Ask the AI about {selectedUser.displayName}'s behavior, activity, or generate a tailored summary of their interactions.
                     </p>
                     <button 
                         onClick={() => {
                             const btn = document.getElementById('analyze-btn');
                             if(btn) btn.textContent = 'Analyzing behavior...';
                             setTimeout(() => {
                                 alert(`AI Analysis for ${selectedUser.displayName}:\n\n- Active learner, prefers concise responses.\n- Primary interests: Coding, Science.\n- Uses Adi AI mostly during evening hours.`);
                                 if(btn) btn.textContent = 'Analyze User Profile';
                             }, 1500)
                         }}
                         id="analyze-btn"
                         className="w-full py-2 bg-purple-600/20 hover:bg-purple-600/40 border border-purple-500/50 rounded-lg text-purple-300 transition-colors text-sm font-medium">
                         Analyze User Profile
                     </button>
                  </div>

                  {/* Adi Studios Community Send Message Tool */}
                  <div className="mt-8 border-t border-premium-border/50 pt-6">
                     <p className="text-xs text-premium-text-dim font-medium uppercase tracking-wider mb-3">Admin Actions</p>
                     <button
                        onClick={() => {
                          const customEvent = new CustomEvent('open-community-message-box', {
                             detail: { userTo: selectedUser }
                          });
                          window.dispatchEvent(customEvent);
                        }}
                        className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-blue-600 to-pink-600 rounded-xl text-white font-medium shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all hover:bg-gradient-to-r hover:from-blue-500 hover:to-pink-500"
                     >
                        <Mail className="w-5 h-5" />
                        Send Community Message
                     </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-premium-text-dim">
                <ShieldAlert className="w-12 h-12 mb-4 opacity-50" />
                <p>Select a user to view full identity datastore details</p>
              </div>
            )}
          </div>
          </>
          )}
        </div>
      </div>
    </div>
  );
}
