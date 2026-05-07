import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";

const API_BASE = "http://localhost:3001";
const TOKEN_STORAGE_KEY = "vault_admin_ui_token";

function maskSecretValue(value) {
  if (value === null || value === undefined) return "••••••••";
  const s = String(value);
  if (!s) return "••••••••";
  return "•".repeat(Math.min(12, Math.max(8, s.length)));
}

function maskId(value) {
  if (value === null || value === undefined) return "••••••••";
  const s = String(value);
  if (!s) return "••••••••";
  if (s.length <= 8) return "•".repeat(Math.max(8, s.length));
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function parseKvPairs(text) {
  if (typeof text !== "string") return [];
  const lines = text.split(/\r?\n/);
  const pairs = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const withoutExport = line.startsWith("export ") ? line.slice(7).trim() : line;
    if (!withoutExport) continue;

    let key = "";
    let value = "";

    const eqIndex = withoutExport.indexOf("=");
    const colonIndex = withoutExport.indexOf(":");

    if (eqIndex > 0) {
      key = withoutExport.slice(0, eqIndex).trim();
      value = withoutExport.slice(eqIndex + 1).trim();
    } else if (colonIndex > 0) {
      key = withoutExport.slice(0, colonIndex).trim();
      value = withoutExport.slice(colonIndex + 1).trim();
    } else {
      const firstSpace = withoutExport.search(/\s/);
      if (firstSpace > 0) {
        key = withoutExport.slice(0, firstSpace).trim();
        value = withoutExport.slice(firstSpace).trim();
      }
    }

    if (!key) continue;
    pairs.push({ key, value });
  }

  const deduped = new Map();
  for (const p of pairs) deduped.set(p.key, p.value);
  return Array.from(deduped.entries()).map(([k, v]) => ({ key: k, value: v }));
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || "");
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState("apps"); // "apps", "users", or "settings"

  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const [appName, setAppName] = useState("");

  // =============================
  // PASSWORD CHANGE STATE
  // =============================
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // =============================
  // MULTI KV STATE
  // =============================
  const [secrets, setSecrets] = useState([{ key: "", value: "" }]);

  const [roleId, setRoleId] = useState("");
  const [secretId, setSecretId] = useState("");

  const [rotateKey, setRotateKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const [apps, setApps] = useState([]);
  const [openAppName, setOpenAppName] = useState("");
  const [appSecrets, setAppSecrets] = useState({});
  const [revealedAppSecrets, setRevealedAppSecrets] = useState({});
  const [revealedAppMeta, setRevealedAppMeta] = useState({});
  const [showRoleId, setShowRoleId] = useState(false);

  const [registerUsername, setRegisterUsername] = useState("");
  const [registerPassword, setRegisterPassword] = useState("");
  const [registerRole, setRegisterRole] = useState("developer");
  const [users, setUsers] = useState([]);
  const [usersRoleDraft, setUsersRoleDraft] = useState({});
  const [usersLoading, setUsersLoading] = useState(false);
  const [inputValueVisibility, setInputValueVisibility] = useState({});

  const api = useMemo(() => {
    const instance = axios.create({ baseURL: API_BASE });
    instance.interceptors.request.use((config) => {
      if (token) config.headers.Authorization = `Bearer ${token}`;
      return config;
    });
    return instance;
  }, [token]);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken("");
    setUser(null);
    setApps([]);
    setAppName("");
    setRoleId("");
    setSecretId("");
    setOpenAppName("");
    setAppSecrets({});
    setRevealedAppSecrets({});
    setRevealedAppMeta({});
    setShowRoleId(false);
    setActiveTab("apps");
    setOldPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }, []);

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      return alert("New passwords do not match");
    }
    try {
      await api.post("/me/change-password", { oldPassword, newPassword });
      alert("✅ Password changed successfully");
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      alert(err?.response?.data?.message || "Error changing password");
    }
  };

  const loadApps = useCallback(async () => {
    try {
      const res = await api.get("/apps");
      setApps(res.data.apps || []);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) logout();
    }
  }, [api, logout]);

  const loadUsers = useCallback(async () => {
    try {
      setUsersLoading(true);
      const res = await api.get("/users");
      const list = res.data.users || [];
      setUsers(list);
      setUsersRoleDraft((prev) => {
        const next = { ...prev };
        list.forEach((u) => {
          if (next[u.username] === undefined) next[u.username] = u.role;
        });
        return next;
      });
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401) logout();
    } finally {
      setUsersLoading(false);
    }
  }, [api, logout]);

  const loadSecretsForApp = useCallback(
    async (name, force = false) => {
      if (!name) return;
      const existing = appSecrets[name];
      if (!force && existing?.status === "loaded") return;
      if (!force && existing?.status === "loading") return;

      setAppSecrets((prev) => ({ ...prev, [name]: { status: "loading", data: {}, keys: [], error: "" } }));
      try {
        const res = await api.get(`/apps/${encodeURIComponent(name)}/secrets`);
        const secrets = res.data.secrets || {};
        const keys = Array.isArray(res.data.keys) ? res.data.keys : Object.keys(secrets);
        setAppSecrets((prev) => ({
          ...prev,
          [name]: { status: "loaded", data: secrets, keys, error: "" },
        }));
      } catch (err) {
        setAppSecrets((prev) => ({
          ...prev,
          [name]: { status: "error", data: {}, keys: [], error: err?.response?.data?.message || "Error loading secrets" },
        }));
      }
    },
    [api, appSecrets]
  );

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const me = await api.get("/me");
        setUser(me.data.user);
        await loadApps();
        if (me.data.user?.role === "admin") await loadUsers();
      } catch (err) {
        logout();
      }
    })();
  }, [api, loadApps, loadUsers, logout, token]);

  const login = async () => {
    try {
      const res = await axios.post(`${API_BASE}/auth/login`, {
        username: loginUsername,
        password: loginPassword,
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, res.data.token);
      setToken(res.data.token);
      setUser(res.data.user);
      setLoginPassword("");
    } catch (err) {
      alert("Invalid username or password");
    }
  };

  const registerUser = async () => {
    try {
      await api.post("/users", {
        username: registerUsername,
        password: registerPassword,
        role: registerRole,
      });
      alert(`✅ User created: ${registerUsername} (${registerRole})`);
      setRegisterUsername("");
      setRegisterPassword("");
      setRegisterRole("developer");
      await loadUsers();
    } catch (err) {
      alert(err?.response?.data?.message || "Error creating user");
    }
  };

  const updateUserRole = async (username) => {
    try {
      const role = usersRoleDraft[username];
      const res = await api.put(`/users/${encodeURIComponent(username)}`, { role });
      setUsers((prev) => prev.map((u) => (u.username === username ? { ...u, role: res.data.user.role } : u)));
      alert("✅ User updated");
    } catch (err) {
      alert(err?.response?.data?.message || "Error updating user");
    }
  };

  const deleteUser = async (username) => {
    try {
      await api.delete(`/users/${encodeURIComponent(username)}`);
      setUsers((prev) => prev.filter((u) => u.username !== username));
      setUsersRoleDraft((prev) => {
        const next = { ...prev };
        delete next[username];
        return next;
      });
      alert("🗑 User deleted");
    } catch (err) {
      alert(err?.response?.data?.message || "Error deleting user");
    }
  };

  const addRow = () => setSecrets([...secrets, { key: "", value: "" }]);

  const deleteRow = (index) => {
    setSecrets((prev) => {
      if (prev.length <= 1) return [{ key: "", value: "" }];
      return prev.filter((_, i) => i !== index);
    });
  };

  const applyPastedPairsAtIndex = (index, pairs) => {
    setSecrets((prev) => {
      const next = [...prev];
      for (let i = 0; i < pairs.length; i++) {
        const pos = index + i;
        if (pos < next.length) next[pos] = pairs[i];
        else next.push(pairs[i]);
      }
      return next;
    });
  };

  const toggleInputValueVisibility = (index) => {
    setInputValueVisibility((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const toggleRevealedSecret = (app, key) => {
    setRevealedAppSecrets((prev) => {
      const appState = prev[app] || {};
      return { ...prev, [app]: { ...appState, [key]: !appState[key] } };
    });
  };

  const toggleRevealedRoleId = (app) => {
    setRevealedAppMeta((prev) => {
      const appState = prev[app] || {};
      return { ...prev, [app]: { ...appState, role_id: !appState.role_id } };
    });
  };

  const updateRow = (index, field, value) => {
    const updated = [...secrets];
    updated[index][field] = value;
    setSecrets(updated);
  };

  const createApp = async () => {
    try {
      const res = await api.post("/create-app", { appName });
      setRoleId(res.data.role_id);
      setSecretId(res.data.secret_id);
      await loadApps();
    } catch (err) {
      alert(err?.response?.data?.message || "Error creating app");
    }
  };

  const addSecrets = async () => {
    try {
      await api.post("/add-secrets-batch", { appName, secrets });
      alert("✅ All secrets saved");
      if (openAppName === appName) await loadSecretsForApp(appName, true);
    } catch (err) {
      alert(err?.response?.data?.message || "Error adding secrets");
    }
  };

  const rotateSecret = async () => {
    try {
      await api.post("/rotate-secret", { appName, key: rotateKey, newValue });
      alert("🔄 Secret rotated");
      if (openAppName === appName) await loadSecretsForApp(appName, true);
    } catch (err) {
      alert(err?.response?.data?.message || "Error rotating secret");
    }
  };

  const regenerateSecretId = async () => {
    try {
      const res = await api.post("/regenerate-secret-id", { appName });
      setSecretId(res.data.secret_id);
      alert("🔑 New Secret ID generated");
    } catch (err) {
      alert(err?.response?.data?.message || "Error regenerating Secret ID");
    }
  };

  const deleteSelectedApp = async () => {
    if (!appName) return;
    try {
      await api.delete(`/apps/${encodeURIComponent(appName)}`);
      setAppName("");
      setRoleId("");
      setSecretId("");
      setOpenAppName("");
      await loadApps();
      alert("🗑️ App deleted");
    } catch (err) {
      alert(err?.response?.data?.message || "Error deleting app");
    }
  };

  const deleteSecretKey = async (app, key) => {
    if (!window.confirm(`Are you sure you want to delete the secret key '${key}'?`)) return;
    try {
      await api.delete(`/apps/${encodeURIComponent(app)}/secrets/${encodeURIComponent(key)}`);
      await loadSecretsForApp(app, true);
      alert(`🗑️ Secret key '${key}' deleted`);
    } catch (err) {
      alert(err?.response?.data?.message || "Error deleting secret key");
    }
  };

  const toggleAccordion = (app) => {
    if (openAppName === app.appName) {
      setOpenAppName("");
      return;
    }
    setOpenAppName(app.appName);
    setAppName(app.appName);
    setRoleId(app.role_id || "");
    setSecretId("");
    loadSecretsForApp(app.appName);
  };

  if (!token || !user) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="max-w-md w-full bg-white rounded-xl shadow-lg p-8">
          <h1 className="text-2xl font-bold text-gray-900 text-center mb-6">Vault Admin UI</h1>
          <div className="space-y-4">
            <input
              className="w-full h-12 px-4 rounded-lg border border-gray-300 focus:ring-2 focus:ring-gray-900 outline-none transition"
              placeholder="Username"
              value={loginUsername}
              onChange={(e) => setLoginUsername(e.target.value)}
            />
            <input
              className="w-full h-12 px-4 rounded-lg border border-gray-300 focus:ring-2 focus:ring-gray-900 outline-none transition"
              placeholder="Password"
              type="password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
            />
            <button
              className="w-full h-12 bg-gray-900 text-white rounded-lg font-semibold hover:bg-gray-800 transition"
              onClick={login}
            >
              Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {/* Sidebar */}
      <div className="w-64 bg-gray-900 text-white flex flex-col">
        <div className="p-6 text-xl font-bold border-b border-gray-800">Vault Manager</div>
        <nav className="flex-1 p-4 space-y-2">
          <button
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition ${activeTab === "apps" ? "bg-gray-800 text-white" : "text-gray-400 hover:bg-gray-800 hover:text-white"}`}
            onClick={() => setActiveTab("apps")}
          >
            📦 Apps
          </button>
          {user.role === "admin" && (
            <button
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition ${activeTab === "users" ? "bg-gray-800 text-white" : "text-gray-400 hover:bg-gray-800 hover:text-white"}`}
              onClick={() => setActiveTab("users")}
            >
              👥 Users
            </button>
          )}
          <button
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition ${activeTab === "settings" ? "bg-gray-800 text-white" : "text-gray-400 hover:bg-gray-800 hover:text-white"}`}
            onClick={() => setActiveTab("settings")}
          >
            ⚙️ Settings
          </button>
        </nav>
        <div className="p-4 border-t border-gray-800">
          <div className="px-4 py-2 text-sm text-gray-400">
            <div className="font-medium text-white">{user.username}</div>
            <div>{user.role}</div>
          </div>
          <button
            className="w-full mt-2 flex items-center gap-3 px-4 py-2 text-sm text-red-400 hover:bg-gray-800 rounded-lg transition"
            onClick={logout}
          >
            Logout
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-auto">
        <header className="bg-white border-b border-gray-200 h-16 flex items-center px-8">
          <h2 className="text-lg font-semibold text-gray-800 capitalize">{activeTab}</h2>
        </header>

        <main className="p-8 max-w-5xl">
          {activeTab === "apps" ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Apps List */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider">Registered Apps</h3>
                {apps.length === 0 ? (
                  <div className="bg-white p-6 rounded-xl border border-dashed border-gray-300 text-center text-gray-500">
                    No applications registered yet.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {apps.map((a) => (
                      <div key={a.appName} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                        <button
                          className={`w-full px-5 py-4 text-left flex items-center justify-between hover:bg-gray-50 transition ${openAppName === a.appName ? "bg-gray-50 border-b border-gray-100" : ""}`}
                          onClick={() => toggleAccordion(a)}
                        >
                          <div>
                            <div className="font-semibold text-gray-900">{a.appName}</div>
                            <div className="text-xs text-gray-500">owner: {a.owner}</div>
                          </div>
                          <div className="text-xs text-gray-400">{a.createdAt ? new Date(a.createdAt).toLocaleDateString() : ""}</div>
                        </button>
                        {openAppName === a.appName && (
                          <div className="p-5 space-y-4">
                            {/* Role ID */}
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-500 font-medium">Role ID</span>
                              <div className="flex items-center gap-3">
                                <code className="bg-gray-100 px-2 py-1 rounded text-gray-700">
                                  {revealedAppMeta?.[a.appName]?.role_id ? a.role_id : maskId(a.role_id)}
                                </code>
                                <button onClick={() => toggleRevealedRoleId(a.appName)} className="text-gray-400 hover:text-gray-600">
                                  {revealedAppMeta?.[a.appName]?.role_id ? "🙈" : "👁"}
                                </button>
                              </div>
                            </div>

                            {/* Secret ID (Visible when generated/rotated) */}
                            {secretId && appName === a.appName && (
                              <div className="flex items-center justify-between text-sm animate-pulse">
                                <span className="text-blue-600 font-bold">New Secret ID</span>
                                <div className="flex items-center gap-3">
                                  <code className="bg-blue-50 text-blue-700 px-2 py-1 rounded border border-blue-100">
                                    {secretId}
                                  </code>
                                  <button
                                    onClick={() => {
                                      navigator.clipboard.writeText(secretId);
                                      alert("Copied to clipboard!");
                                    }}
                                    className="text-blue-400 hover:text-blue-600"
                                    title="Copy to clipboard"
                                  >
                                    📋
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="h-px bg-gray-100" />
                            <div>
                              <div className="text-sm font-medium text-gray-500 mb-3">Secrets</div>
                              {(() => {
                                const state = appSecrets[a.appName];
                                if (!state || state.status === "loading") return <div className="text-xs text-gray-400">Loading...</div>;
                                const keys = Array.isArray(state.keys) ? state.keys : Object.keys(state.data || {});
                                if (keys.length === 0) return <div className="text-xs text-gray-400 italic">No secrets defined.</div>;
                                return (
                                  <div className="space-y-2">
                                    {keys.map((k) => (
                                      <div key={k} className="flex items-center justify-between text-sm bg-gray-50 p-2 rounded-lg group">
                                        <span className="font-medium text-gray-700">{k}</span>
                                        <div className="flex items-center gap-3">
                                          <code className="text-gray-600">
                                            {revealedAppSecrets?.[a.appName]?.[k] ? state.data?.[k] : maskSecretValue(state.data?.[k])}
                                          </code>
                                          <button onClick={() => toggleRevealedSecret(a.appName, k)} className="text-gray-400 hover:text-gray-600">
                                            {revealedAppSecrets?.[a.appName]?.[k] ? "🙈" : "👁"}
                                          </button>
                                          {user.role === "developer" && (
                                            <button
                                              onClick={() => deleteSecretKey(a.appName, k)}
                                              className="text-gray-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                              title="Delete key"
                                            >
                                              🗑
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Management (only for developers) */}
              <div className="space-y-8">
                {user.role === "developer" ? (
                  <>
                    <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                      <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-4">Create New App</h3>
                      <div className="flex gap-2">
                        <input
                          className="flex-1 h-10 px-3 rounded-lg border border-gray-300 focus:ring-2 focus:ring-gray-900 outline-none"
                          placeholder="Application Name"
                          value={appName}
                          onChange={(e) => setAppName(e.target.value)}
                        />
                        <button className="bg-gray-900 text-white px-4 py-2 rounded-lg font-medium hover:bg-gray-800" onClick={createApp}>
                          Create
                        </button>
                      </div>
                    </div>

                    {openAppName && (
                      <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm space-y-6">
                        {/* Section 1: Add New Secrets */}
                        <div>
                          <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                            <span>➕ Add New Secrets</span>
                            <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-bold">New</span>
                          </h3>
                          <div className="space-y-3">
                            {secrets.map((s, idx) => (
                              <div key={idx} className="flex gap-2">
                                <input
                                  className="flex-1 h-10 px-3 rounded-lg border border-gray-300 text-sm outline-none focus:ring-1 focus:ring-gray-900"
                                  placeholder="New Key"
                                  value={s.key}
                                  onChange={(e) => updateRow(idx, "key", e.target.value)}
                                  onPaste={(e) => {
                                    const text = e.clipboardData?.getData("text") || "";
                                    const parsed = parseKvPairs(text);
                                    if (parsed.length > 0) {
                                      e.preventDefault();
                                      applyPastedPairsAtIndex(idx, parsed);
                                    }
                                  }}
                                />
                                <input
                                  className="flex-1 h-10 px-3 rounded-lg border border-gray-300 text-sm outline-none focus:ring-1 focus:ring-gray-900"
                                  placeholder="Value"
                                  type={inputValueVisibility[idx] ? "text" : "password"}
                                  value={s.value}
                                  onChange={(e) => updateRow(idx, "value", e.target.value)}
                                />
                                <button onClick={() => toggleInputValueVisibility(idx)} className="p-2 text-gray-400 hover:text-gray-600">
                                  {inputValueVisibility[idx] ? "🙈" : "👁"}
                                </button>
                                <button onClick={() => deleteRow(idx)} className="p-2 text-red-400 hover:text-red-600">
                                  🗑
                                </button>
                              </div>
                            ))}
                            <div className="flex justify-between items-center pt-2">
                              <button className="text-sm font-medium text-gray-600 hover:text-gray-900 flex items-center gap-1" onClick={addRow}>
                                <span>+</span> Add Row
                              </button>
                              <button className="bg-gray-900 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-800" onClick={addSecrets}>
                                Save New Secrets
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="h-px bg-gray-100" />

                        {/* Section 2: Rotate Existing Secrets */}
                        <div>
                          <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                            <span>🔄 Rotate Existing Secret</span>
                            <span className="text-[10px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-bold">Update</span>
                          </h3>
                          <div className="space-y-3">
                            <div className="flex gap-2">
                              <select
                                className="flex-1 h-10 px-3 rounded-lg border border-gray-300 text-sm outline-none focus:ring-1 focus:ring-gray-900 bg-white"
                                value={rotateKey}
                                onChange={(e) => setRotateKey(e.target.value)}
                              >
                                <option value="">Select a key to rotate...</option>
                                {(appSecrets[openAppName]?.keys || Object.keys(appSecrets[openAppName]?.data || {})).map(k => (
                                  <option key={k} value={k}>{k}</option>
                                ))}
                              </select>
                              <input
                                className="flex-1 h-10 px-3 rounded-lg border border-gray-300 text-sm outline-none focus:ring-1 focus:ring-gray-900"
                                placeholder="New Value"
                                type="password"
                                value={newValue}
                                onChange={(e) => setNewValue(e.target.value)}
                              />
                            </div>
                            <div className="flex justify-end">
                              <button
                                className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                                onClick={rotateSecret}
                                disabled={!rotateKey || !newValue}
                              >
                                Rotate Secret
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="h-px bg-gray-100" />

                        <div>
                          <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-4">Advanced Actions</h3>
                          <div className="flex flex-wrap gap-3">
                            <button className="border border-gray-300 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50" onClick={regenerateSecretId}>
                              Rotate Secret ID
                            </button>
                            <button className="bg-red-50 text-red-600 border border-red-100 px-4 py-2 rounded-lg text-sm font-medium hover:bg-red-100" onClick={deleteSelectedApp}>
                              Delete App
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="bg-blue-50 border border-blue-100 p-6 rounded-xl text-blue-700 text-sm">
                    <strong>Admin View:</strong> You have read-only access to all registered applications and their secret keys.
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === "users" ? (
            <div className="space-y-6">
              {/* User Registration */}
              <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-4">Register New User</h3>
                <div className="flex flex-wrap gap-3">
                  <input
                    className="flex-1 min-w-[200px] h-10 px-3 rounded-lg border border-gray-300 outline-none"
                    placeholder="Username"
                    value={registerUsername}
                    onChange={(e) => setRegisterUsername(e.target.value)}
                  />
                  <input
                    className="flex-1 min-w-[200px] h-10 px-3 rounded-lg border border-gray-300 outline-none"
                    type="password"
                    placeholder="Password"
                    value={registerPassword}
                    onChange={(e) => setRegisterPassword(e.target.value)}
                  />
                  <select
                    className="h-10 px-3 rounded-lg border border-gray-300 bg-white outline-none"
                    value={registerRole}
                    onChange={(e) => setRegisterRole(e.target.value)}
                  >
                    <option value="developer">Developer</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button className="bg-gray-900 text-white px-6 py-2 rounded-lg font-medium hover:bg-gray-800" onClick={registerUser}>
                    Create
                  </button>
                </div>
              </div>

              {/* Users List */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <table className="w-full text-left">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      <th className="px-6 py-3 text-xs font-bold text-gray-500 uppercase">Username</th>
                      <th className="px-6 py-3 text-xs font-bold text-gray-500 uppercase">Role</th>
                      <th className="px-6 py-3 text-xs font-bold text-gray-500 uppercase text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {users.map((u) => (
                      <tr key={u.username}>
                        <td className="px-6 py-4 font-medium text-gray-900">{u.username}</td>
                        <td className="px-6 py-4">
                          <select
                            className="bg-transparent outline-none focus:ring-1 focus:ring-gray-300 rounded px-1"
                            value={usersRoleDraft[u.username] || u.role}
                            onChange={(e) => setUsersRoleDraft((prev) => ({ ...prev, [u.username]: e.target.value }))}
                          >
                            <option value="developer">Developer</option>
                            <option value="admin">Admin</option>
                          </select>
                        </td>
                        <td className="px-6 py-4 text-right space-x-3">
                          <button onClick={() => updateUserRole(u.username)} className="text-blue-600 text-sm font-semibold hover:underline">
                            Save
                          </button>
                          <button
                            onClick={() => deleteUser(u.username)}
                            className="text-red-600 text-sm font-semibold hover:underline disabled:opacity-30"
                            disabled={u.username === user.username}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : activeTab === "settings" ? (
            <div className="max-w-md">
              <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-4">Change Password</h3>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Current Password</label>
                    <input
                      className="w-full h-10 px-3 rounded-lg border border-gray-300 outline-none focus:ring-2 focus:ring-gray-900"
                      type="password"
                      value={oldPassword}
                      onChange={(e) => setOldPassword(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">New Password</label>
                    <input
                      className="w-full h-10 px-3 rounded-lg border border-gray-300 outline-none focus:ring-2 focus:ring-gray-900"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Confirm New Password</label>
                    <input
                      className="w-full h-10 px-3 rounded-lg border border-gray-300 outline-none focus:ring-2 focus:ring-gray-900"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                  <button
                    className="w-full bg-gray-900 text-white px-6 py-2 rounded-lg font-medium hover:bg-gray-800 transition"
                    onClick={changePassword}
                  >
                    Update Password
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

export default App;
