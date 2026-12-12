import { LIMITS, ROLES, planRemoval, planRoleChange, validateNewUser } from '@inspecthub/domain';
import { useState } from 'react';
import { ErrorMessage } from '../../components/state/ErrorMessage.jsx';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useMe } from '../../hooks/useAuth.js';
import { useAddUser, useChangeRole, useRemoveUser, useUsers } from '../../hooks/useUsers.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';
import { Time } from '../../components/common/Time.jsx';

// Whether a domain rule allows this, without the error: own account and removed users can't change.
const allowed = (plan) => {
  try {
    plan();
    return true;
  } catch {
    return false;
  }
};

/** Users: add, change role, remove (FR-USR-2 to FR-USR-8). The server checks every change. */
export function UsersPage() {
  const me = useMe();
  const users = useUsers();
  const changeRole = useChangeRole();
  const remove = useRemoveUser();
  const actor = me.data.user;
  const items = users.data?.items ?? [];

  function confirmRemove(user) {
    if (window.confirm(`Remove ${user.displayName}? They will be signed out and can't sign in.`)) {
      remove.mutate(user.id);
    }
  }

  return (
    <>
      <PageHeader
        title="Users"
        status={<StaleIndicator query={users} />}
        description="Add people, change their role, or remove their access."
      />
      <AddUserForm />
      <h2>Everyone in {me.data.tenant.name}</h2>
      <ErrorMessage error={changeRole.error ?? remove.error} />
      <QueryState query={users} isEmpty={items.length === 0} empty="No users.">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Added</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((user) => {
                const editable = allowed(() => planRemoval(actor, user));
                const busy =
                  (changeRole.isPending && changeRole.variables.id === user.id) ||
                  (remove.isPending && remove.variables === user.id);
                return (
                  <tr key={user.id}>
                    <td title={user.displayName}>{user.displayName}</td>
                    <td title={user.email}>{user.email}</td>
                    <td>
                      <select
                        aria-label={`Role of ${user.displayName}`}
                        value={user.role}
                        disabled={busy || !allowed(() => planRoleChange(actor, user, user.role))}
                        onChange={(e) => changeRole.mutate({ id: user.id, role: e.target.value })}
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{user.active ? 'active' : 'removed'}</td>
                    <td className="num">
                      <Time value={user.createdAt} />
                    </td>
                    <td className="actions-col">
                      {editable && (
                        <button
                          type="button"
                          className="danger"
                          disabled={busy}
                          onClick={() => confirmRemove(user)}
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </QueryState>
    </>
  );
}

const NEW_USER = { email: '', displayName: '', role: 'inspector', temporaryPassword: '' };

/** Add a user with a temporary password, checked by the same rules the server uses (A-23). */
function AddUserForm() {
  const add = useAddUser();
  const [form, setForm] = useState(NEW_USER);
  const [errors, setErrors] = useState({});
  const update = (name) => (event) => setForm({ ...form, [name]: event.target.value });

  const byField = (fields) => Object.fromEntries(fields.map((f) => [f.field, f.message]));

  function submit(event) {
    event.preventDefault();
    try {
      validateNewUser(form);
    } catch (error) {
      return setErrors(byField(error.details?.fields ?? []));
    }
    setErrors({});
    return add.mutate(form, {
      onSuccess: () => setForm(NEW_USER),
      onError: (error) => setErrors(byField(error.details?.fields ?? [])),
    });
  }

  const problem = (name) => errors[name] && <div className="field-error">{errors[name]}</div>;
  return (
    <form className="filters" onSubmit={submit} noValidate>
      <label>
        Email
        <input type="email" value={form.email} onChange={update('email')} />
        {problem('email')}
      </label>
      <label>
        Name
        <input
          value={form.displayName}
          maxLength={LIMITS.DISPLAY_NAME_MAX_LENGTH}
          onChange={update('displayName')}
        />
        {problem('displayName')}
      </label>
      <label>
        Role
        <select value={form.role} onChange={update('role')}>
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
      </label>
      <label>
        Temporary password
        <input
          type="password"
          autoComplete="new-password"
          value={form.temporaryPassword}
          onChange={update('temporaryPassword')}
        />
        {problem('temporaryPassword')}
      </label>
      <div className="filter-actions">
        <button type="submit" className="primary" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add user'}
        </button>
      </div>
      {add.error?.code !== 'VALIDATION_FAILED' && <ErrorMessage error={add.error} />}
    </form>
  );
}
