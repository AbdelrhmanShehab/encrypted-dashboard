"use client";
import InfoTip from "../../components/InfoTip";


import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { getFirebaseError } from "../../utils/firebaseErrors";

import RoleGuard from "../../components/RoleGuard";

export default function CreateUserPage() {
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <CreateUserContent />
    </RoleGuard>
  );
}

function CreateUserContent() {
  const { user: currentAdmin } = useAuth();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "editor",
  });

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    setError("");
    setSuccess("");
  };

  const handleCreateUser = async () => {
    if (!form.name || !form.email || !form.password) {
      return setError("All fields are required.");
    }

    try {
      setLoading(true);

      const token = await currentAdmin.getIdToken();
      const response = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(form),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to create user');
      setSuccess('User created successfully.');
      setForm({ name: '', email: '', password: '', role: 'editor' });
    } catch (err) {
      setError(err.message || getFirebaseError(err.code));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto p-6 bg-white dark:bg-[#000000] rounded-lg shadow">
      <h1 className="text-2xl font-bold mb-4">Create Employee<InfoTip label="Create Employee" /></h1>

      {error && <p className="text-red-500 mb-3">{error}</p>}
      {success && <p className="text-green-500 mb-3">{success}</p>}

      <div className="mt-3 flex items-center gap-1"><label htmlFor="create-name" className="text-sm">Full Name</label><InfoTip label="Full Name" /></div>
      <input
        id="create-name"
        name="name"
        placeholder="Full Name"
        className="input"
        value={form.name}
        onChange={handleChange}
      />

      <div className="mt-3 flex items-center gap-1"><label htmlFor="create-email" className="text-sm">Email</label><InfoTip label="Email" /></div>
      <input
        id="create-email"
        name="email"
        placeholder="Email"
        className="input"
        value={form.email}
        onChange={handleChange}
      />

      <div className="mt-3 flex items-center gap-1"><label htmlFor="create-password" className="text-sm">Password</label><InfoTip label="Password" /></div>
      <input
        id="create-password"
        name="password"
        type="password"
        placeholder="Password"
        className="input"
        value={form.password}
        onChange={handleChange}
      />

      <div className="mt-3 flex items-center gap-1"><label htmlFor="create-role" className="text-sm">Role</label><InfoTip label="Role" /></div>
      <select
        id="create-role"
        name="role"
        className="input"
        value={form.role}
        onChange={handleChange}
      >
        <option value="admin">Admin</option>
        <option value="worker">Worker</option>
        <option value="editor">Customer</option>
      </select>

      <button
        disabled={loading}
        onClick={handleCreateUser}
        className="w-full bg-black text-white py-2 rounded mt-2 disabled:opacity-50"
      >
        {loading ? "Creating..." : "Create User"}
      </button>
    </div>
  );
}
