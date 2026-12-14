import { useEffect, useState } from "react";
import { Check, Mail, RotateCw, UserPlus, Users } from "lucide-react";
import { Account, api, message, Workspace } from "./library";
import { Modal } from "./shared";

type Role = "editor" | "viewer";
type Member = { id: number; username: string; role: Role; active: boolean; expires_at: string };
type Invitation = { id: number; name: string; owner: string; role: Role; expires_at: string };

const inbox = "/api/invitations";
const expires = (date: string) => "Expires " + new Date(date).toLocaleDateString();

export function Sharing({
  space,
  user,
  close,
  joined,
}: {
  space: Workspace;
  user: Account;
  close: () => void;
  joined: (spaces: Workspace[], id: number) => void;
}) {
  const owner = space.role === "owner";
  const path = "/api/workspaces/" + space.id + "/members";
  const [tab, setTab] = useState<"access" | "invites">("access");
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(!user.demo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const disabled = busy || loading;
  useEffect(() => {
    if (user.demo) return;
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([api<Invitation[]>(inbox), owner ? api<Member[]>(path) : Promise.resolve([])])
      .then(([pending, people]) => {
        if (active) {
          setInvites(pending);
          setMembers(people);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [owner, path, reload, user.demo]);

  async function act(run: () => Promise<unknown>, success: string) {
    if (disabled) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      if (success) {
        setNotice(success);
        setReload((n) => n + 1);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    void act(
      async () => {
        await api(path, "POST", { username: username.trim(), role });
        setUsername("");
        setRole("viewer");
      },
      "Invitation sent to " + username.trim() + ".",
    );
  }
  function remove(person: Member) {
    const prompt = person.active
      ? "Remove " +
        person.username +
        " from this workspace? Their unfinished imports will be cancelled."
      : "Cancel the invitation for " + person.username + "?";
    if (confirm(prompt))
      void act(
        () => api(path + "/" + person.id, "DELETE"),
        person.active ? "Access revoked." : "Invitation cancelled.",
      );
  }
  function update(person: Member, role: string) {
    if (
      role === "viewer" &&
      !confirm("Make " + person.username + " a viewer? Their unfinished imports will be cancelled.")
    )
      return;
    if (
      role === "editor" &&
      !confirm("Allow " + person.username + " to edit and delete items in this workspace?")
    )
      return;
    void act(() => api(path + "/" + person.id, "PUT", { role }), "Role updated.");
  }
  function accept(invite: Invitation) {
    void act(async () => {
      const grant = await api<{ workspace_id: number }>(
        inbox + "/" + invite.id + "/accept",
        "POST",
      );
      const spaces = await api<Workspace[]>("/api/workspaces");
      joined(spaces, grant.workspace_id);
    }, "");
  }
  return (
    <Modal
      title="Workspace sharing"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="sharing">
        <div className="shareHeading">
          <div className="tile">
            <Users />
          </div>
          <div>
            <strong>{space.name}</strong>
            <small>
              {user.demo
                ? "Demo workspace"
                : owner
                  ? "You own this workspace"
                  : "Owned by " + space.owner + " · " + space.role}
            </small>
          </div>
        </div>
        {user.demo ? (
          <p>
            Sharing is available to registered local accounts. The sample library stays private and
            expires after 24 hours.
          </p>
        ) : (
          <>
            <div className="shareTabs">
              <button
                aria-pressed={tab === "access"}
                disabled={busy}
                onClick={() => setTab("access")}
              >
                <Users />
                Access
              </button>
              <button
                aria-pressed={tab === "invites"}
                disabled={busy}
                onClick={() => setTab("invites")}
              >
                <Mail />
                Invitations ({invites.length})
              </button>
              <button
                className="icon"
                aria-label="Refresh sharing"
                disabled={disabled}
                onClick={() => {
                  setNotice("");
                  setReload((n) => n + 1);
                }}
              >
                <RotateCw />
              </button>
            </div>
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
            {loading && <p>Checking access…</p>}
            {tab === "invites" ? (
              <>
                {!disabled && !invites.length && !error && <p>No pending invitations.</p>}
                {invites.map((invite) => (
                  <div className="person" key={invite.id}>
                    <div>
                      <strong>{invite.name}</strong>
                      <small>
                        From {invite.owner} · {invite.role} · {expires(invite.expires_at)}
                      </small>
                    </div>
                    <button
                      className="text"
                      disabled={disabled}
                      onClick={() =>
                        act(() => api(inbox + "/" + invite.id, "DELETE"), "Invitation declined.")
                      }
                    >
                      Decline
                    </button>
                    <button className="primary" disabled={disabled} onClick={() => accept(invite)}>
                      <Check />
                      Accept
                    </button>
                  </div>
                ))}
              </>
            ) : owner ? (
              <>
                <form onSubmit={send}>
                  <fieldset disabled={disabled}>
                    <label>
                      Invite by username
                      <input
                        required
                        pattern="[a-zA-Z0-9_]{3,32}"
                        minLength={3}
                        maxLength={32}
                        value={username}
                        placeholder="Registered Cortex username"
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    </label>
                    <div className="row">
                      <select
                        aria-label="Invitation role"
                        value={role}
                        onChange={(e) => setRole(e.target.value as Role)}
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                      <button className="primary">
                        <UserPlus />
                        Invite
                      </button>
                    </div>
                    <small>In-app invitations expire after seven days.</small>
                  </fieldset>
                </form>
                <h3>Members and invitations</h3>
                <div className="person">
                  <div>
                    <strong>{user.username} (you)</strong>
                  </div>
                  <small>Owner</small>
                </div>
                {members.map((person) => (
                  <div className="person" key={person.id}>
                    <div>
                      <strong>{person.username}</strong>
                      {!person.active && (
                        <small>
                          Pending · {person.role} · {expires(person.expires_at)}
                        </small>
                      )}
                    </div>
                    {person.active && (
                      <select
                        disabled={disabled}
                        aria-label={"Role for " + person.username}
                        value={person.role}
                        onChange={(e) => update(person, e.target.value)}
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                    )}
                    <button className="text" disabled={disabled} onClick={() => remove(person)}>
                      {person.active ? "Remove" : "Cancel invite"}
                    </button>
                  </div>
                ))}
              </>
            ) : (
              <p>Only {space.owner} can invite people or change your role.</p>
            )}
          </>
        )}
        {(user.demo || tab === "access") && (
          <div className="roles">
            <p>
              <strong>Viewers</strong> can read and search the entire workspace, see history and
              download files.
            </p>
            <p>
              <strong>Editors</strong> can also add, change, restore and permanently delete items.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
