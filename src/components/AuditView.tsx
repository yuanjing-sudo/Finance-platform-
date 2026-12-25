import { useCallback, useEffect, useState } from 'react';
import { Lock, RefreshCw, Shield, Users } from 'lucide-react';
import { authFetch, signInWithGoogle } from '../lib/firebase';

interface AuditLogEntry {
  id: number;
  tenantId: string;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

interface AdminUserRow {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: 'admin' | 'trader' | 'analyst' | 'viewer';
  isActive: boolean;
  lastLoginAt: string;
}

interface Props {
  signedIn: boolean;
  userRole?: string;
  userEmail?: string;
}

export default function AuditView({ signedIn, userRole, userEmail }: Props) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [scope, setScope] = useState<'tenant' | 'all'>('tenant');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const isAdmin = userRole === 'admin';

  const loadData = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/audit?scope=${isAdmin ? scope : 'tenant'}&limit=80`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load audit trail');
      setLogs(data.logs || []);

      if (isAdmin) {
        const uRes = await authFetch('/api/admin/users');
        if (uRes.ok) {
          const uData = await uRes.json();
          setUsers(uData.users || []);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit data');
    } finally {
      setLoading(false);
    }
  }, [signedIn, isAdmin, scope]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRoleChange(userId: string, role: AdminUserRow['role']) {
    setUpdatingId(userId);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Role update rejected');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed');
    } finally {
      setUpdatingId(null);
    }
  }

  if (!signedIn) {
    return (
      <div className="mx-auto max-w-lg border border-slate-800 bg-[#0D1320] p-8 text-center">
        <Lock className="mx-auto h-6 w-6 text-sky-400" />
        <h2 className="mt-3 text-base font-semibold text-white">Sign In Required for Governance & Audit Logs</h2>
        <p className="mt-2 text-xs text-slate-400">
          Every order execution, cancellation, watchlist mutation, alert rule, and role change is recorded in an
          isolated tenant audit trail. Sign in to view your workspace activity.
        </p>
        <button
          onClick={() => void signInWithGoogle()}
          className="mt-5 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <h1 className="text-lg font-semibold text-white">Audit Trail & Access Control</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Signed in as <span className="text-slate-200">{userEmail}</span> · Role:{' '}
            <span className="font-mono uppercase text-sky-300">{userRole}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <div className="flex border border-slate-800 text-xs">
              <button
                onClick={() => setScope('tenant')}
                className={`px-3 py-1.5 ${scope === 'tenant' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'}`}
              >
                My Workspace
              </button>
              <button
                onClick={() => setScope('all')}
                className={`px-3 py-1.5 ${scope === 'all' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:text-white'}`}
              >
                All Tenants
              </button>
            </div>
          )}
          <button
            onClick={() => void loadData()}
            disabled={loading}
            className="flex items-center gap-1.5 border border-slate-700 bg-[#0D1320] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>
      )}

      {isAdmin && users.length > 0 && (
        <section className="border border-slate-800 bg-[#0D1320]">
          <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
            <Users className="h-4 w-4 text-sky-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
              RBAC User Directory ({users.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#090D16] text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-4 py-2.5">Workspace Tenant</th>
                  <th className="px-4 py-2.5">Last Login</th>
                  <th className="px-4 py-2.5">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-100">{u.displayName}</div>
                      <div className="text-[11px] text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">{u.tenantId}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                      {new Date(u.lastLoginAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={u.role}
                        disabled={updatingId === u.id}
                        onChange={(e) => void handleRoleChange(u.id, e.target.value as AdminUserRow['role'])}
                        className="border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-[11px] uppercase text-slate-100"
                      >
                        <option value="admin">admin</option>
                        <option value="trader">trader</option>
                        <option value="analyst">analyst</option>
                        <option value="viewer">viewer</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">
              Append-Only Activity Ledger ({logs.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">Transactional · Tenant Isolated</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#090D16] text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Action</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Resource</th>
                <th className="px-4 py-2.5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No audit events recorded yet. Submit a paper order or alert to populate this ledger.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-sky-300 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-slate-200">{log.actorEmail || 'system'}</div>
                      <div className="font-mono text-[10px] uppercase text-slate-500">{log.actorRole || 'internal'}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-300">
                      {log.resourceType}
                      {log.resourceId ? `:${log.resourceId}` : ''}
                    </td>
                    <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[10px] text-slate-400">
                      {JSON.stringify(log.metadata)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
