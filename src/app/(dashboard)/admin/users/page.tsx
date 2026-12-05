"use client";
import { apiFetch } from "@/lib/network/client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { Pagination } from "@/components/ui/pagination";
import { formatDateTime, formatRelativeTime } from "@/lib/utils";
import { Plus, Search, Users as UsersIcon } from "lucide-react";
import toast from "react-hot-toast";

export default function AdminUsersPage() {
  const [users, setUsers] = React.useState<any[]>([]);
  const [departments, setDepartments] = React.useState<any[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [roleFilter, setRoleFilter] = React.useState("all");
  const [isLoading, setIsLoading] = React.useState(true);

  // New user modal
  const [profilePhoto, setProfilePhoto] = React.useState<File | null>(null);
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editModalOpen, setEditModalOpen] = React.useState(false);
  const [selectedUser, setSelectedUser] = React.useState<any>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [formData, setFormData] = React.useState({
    name: "",
    username: "", phone: "",
    email: "",
    password: "",
    role: "agent" as "noc" | "owner" | "admin" | "agent" | "user",
    departmentId: "",
  });

  const [editFormData, setEditFormData] = React.useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    resetPassword: "",
    role: "agent" as "noc" | "owner" | "admin" | "agent" | "user",
    departmentId: "",
  });

  const fetchUsers = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        perPage: "20",
      });
      if (search) params.set("search", search);
      if (roleFilter !== "all") params.set("role", roleFilter);

      const res = await apiFetch(`/api/users?${params.toString()}`);
      if (!res.ok) throw new Error("Gagal memuat daftar pengguna");
      const data = await res.json();
      setUsers(data.data || []);
      setTotal(data.meta?.total || 0);
    } catch (err: any) {
      toast.error(err.message || "Terjadi kesalahan");
    } finally {
      setIsLoading(false);
    }
  }, [page, search, roleFilter]);

  React.useEffect(() => {
    fetchUsers();
    apiFetch("/api/departments")
      .then((r) => r.json())
      .then(setDepartments)
      .catch(() => {});
  }, [fetchUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const payload: any = {
        name: formData.name,
        username: formData.username, phone: formData.phone,
        email: formData.email,
        password: formData.password,
        role: formData.role,
      };
      if (formData.departmentId && formData.departmentId !== "none") {
        payload.departmentId = formData.departmentId;
      }

      const res = await apiFetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Gagal membuat pengguna");
      }

      const created = await res.json();
      if (profilePhoto) {
        const photo = new FormData(); photo.append("file", profilePhoto); photo.append("userId", created.id);
        try {
          const upload = await apiFetch("/api/users/avatar", { method: "POST", body: photo });
          if (!upload.ok) throw new Error("Upload failed");
        } catch { toast.error("Akun berhasil dibuat, tetapi foto gagal diunggah. Unggah ulang melalui Edit Pengguna."); }
      }
      setProfilePhoto(null);
      toast.success("Pengguna baru berhasil dibuat");
      setModalOpen(false);
      setFormData({
        name: "",
        username: "", phone: "",
        email: "",
        password: "",
        role: "agent",
        departmentId: "",
      });
      fetchUsers();
    } catch (err: any) {
      toast.error(err.message || "Terjadi kesalahan");
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenEdit = (user: any) => {
    setSelectedUser(user);
    setEditFormData({
      name: user.name || "",
      username: user.username || "",
      email: user.email || "",
      phone: user.phone || "",
      resetPassword: "",
      role: user.role,
      departmentId: user.departmentId || "none",
    });
    setEditModalOpen(true);
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setIsSaving(true);
    try {
      const payload: any = {
        name: editFormData.name,
        username: editFormData.username.trim() ? editFormData.username.trim().toLowerCase() : null,
        email: editFormData.email.trim(),
        phone: editFormData.phone.trim() || null,
        role: editFormData.role,
      };
      if (editFormData.resetPassword.trim().length > 0) {
        payload.resetPassword = editFormData.resetPassword;
      }
      if (editFormData.departmentId && editFormData.departmentId !== "none") {
        payload.departmentId = editFormData.departmentId;
      } else {
        payload.departmentId = null;
      }

      const res = await apiFetch(`/api/users/${selectedUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Gagal memperbarui pengguna");
      }

      toast.success("Data pengguna berhasil diperbarui");
      setEditModalOpen(false);
      fetchUsers();
    } catch (err: any) {
      toast.error(err.message || "Terjadi kesalahan");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (userId: string, currentActive: boolean) => {
    try {
      const res = await apiFetch(`/api/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !currentActive }),
      });

      if (!res.ok) throw new Error("Gagal memperbarui status akun");
      toast.success(
        currentActive ? "Akun pengguna dinonaktifkan" : "Akun pengguna diaktifkan"
      );
      fetchUsers();
    } catch (err: any) {
      toast.error(err.message || "Terjadi kesalahan");
    }
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "noc":
        return <Badge variant="purple" className="text-[10px]">NOC Admin</Badge>;
      case "owner":
        return <Badge variant="indigo" className="text-[10px]">Owner</Badge>;
      case "admin":
        return <Badge variant="info" className="text-[10px]">Administrator</Badge>;
      case "agent":
        return <Badge variant="assigned" className="text-[10px]">Teknisi</Badge>;
      default:
        return <Badge variant="default" className="text-[10px]">Pelapor</Badge>;
    }
  };

  return (
    <div className="space-y-4">
      {/* Header (Vercel Style) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <UsersIcon className="h-5 w-5 text-zinc-900 dark:text-zinc-100" /> Manajemen Pengguna
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Kelola akun administrator NOC, owner, admin, teknisi support, dan pengguna helpdesk
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => setModalOpen(true)}
          leftIcon={<Plus className="h-3.5 w-3.5" />}
        >
          Tambah Pengguna
        </Button>
      </div>

      {/* Filters (Vercel Style) */}
      <div className="rounded-xl border border-zinc-200 bg-white p-3.5 shadow-xs flex flex-col gap-3 sm:flex-row sm:items-center justify-between dark:border-zinc-800 dark:bg-black">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Cari nama, username, atau email..."
            className="pl-8 h-8 text-xs font-normal"
          />
        </div>

        <div className="w-48">
          <Select
            value={roleFilter}
            onValueChange={(val) => {
              setRoleFilter(val);
              setPage(1);
            }}
            options={[
              { value: "all", label: "Semua Peran" },
              { value: "noc", label: "NOC Administrator" },
              { value: "owner", label: "Owner" },
              { value: "admin", label: "Administrator" },
              { value: "agent", label: "Teknisi" },
              { value: "user", label: "Pelapor" },
            ]}
          />
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-xl border border-zinc-200 bg-white shadow-xs overflow-hidden dark:border-zinc-800 dark:bg-black">
        {isLoading ? (
          <div className="flex h-64 items-center justify-center">
            <Spinner />
          </div>
        ) : users.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-400">
            Tidak ada pengguna ditemukan.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
            <TableHeader className="bg-zinc-50/50 border-b border-zinc-200 dark:bg-zinc-950/50 dark:border-zinc-800">
              <TableRow>
                <TableHead className="w-52 text-[11px] font-medium text-zinc-500">Nama</TableHead>
                <TableHead className="w-52 text-[11px] font-medium text-zinc-500">Email</TableHead>
                <TableHead className="w-32 text-[11px] font-medium text-zinc-500">Peran</TableHead>
                <TableHead className="w-36 text-[11px] font-medium text-zinc-500">Departemen</TableHead>
                <TableHead className="w-24 text-[11px] font-medium text-zinc-500">Status</TableHead>
                <TableHead className="w-32 text-[11px] font-medium text-zinc-500">Terdaftar</TableHead>
                <TableHead className="w-36 text-right text-[11px] font-medium text-zinc-500">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Avatar
                        name={u.name}
                        src={u.avatarUrl}
                        size="sm"
                        className="h-6 w-6 text-[9px] border border-zinc-200 dark:border-zinc-800"
                      />
                      <div>
                        <span className="font-medium text-xs text-zinc-900 dark:text-zinc-100 block">{u.name}</span>
                        {u.username && (
                          <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">@{u.username}</span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-zinc-500">{u.email}</TableCell>
                  <TableCell>
                    {getRoleBadge(u.role)}
                  </TableCell>
                  <TableCell className="text-xs text-zinc-600 dark:text-zinc-400">
                    {u.department?.name || "—"}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={u.isActive ? "success" : "error"}
                      dot
                      className="text-[10px]"
                    >
                      {u.isActive ? "Aktif" : "Nonaktif"}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[11px] text-zinc-400">
                    {formatRelativeTime(u.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenEdit(u)}
                        className="text-xs h-7 px-2 text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleToggleActive(u.id, u.isActive)}
                        className={`text-xs h-7 px-2 ${
                          u.isActive ? "text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30" : "text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                        }`}
                      >
                        {u.isActive ? "Nonaktifkan" : "Aktifkan"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        )}

        {total > 20 && (
          <div className="border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <Pagination
              currentPage={page}
              totalPages={Math.ceil(total / 20)}
              totalItems={total}
              itemsPerPage={20}
              onPageChange={setPage}
            />
          </div>
        )}
      </div>

      {/* Create User Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="Tambah Pengguna Baru"
        description="Buat akun untuk NOC administrator, owner, admin, teknisi support, atau pelapor"
      >
        <form onSubmit={handleCreateUser} className="space-y-3 pt-2">
          <Input label="Foto profil" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file && file.size > 5 * 1024 * 1024) { toast.error("Foto maksimal 5 MB"); e.target.value = ""; return; } setProfilePhoto(file || null); }} />
          <Input label="Username" required minLength={3} maxLength={50} pattern="[a-zA-Z0-9_.-]+" value={formData.username} onChange={(e) => setFormData({ ...formData, username: e.target.value })} />
          <Input label="Nomor telepon" type="tel" maxLength={50} value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />
          <Input
            label="Nama Lengkap"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder="Budi Santoso"
            required
          />

          <Input
            label="Alamat Email"
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            placeholder="nama@perusahaan.com"
            required
          />

          <Input
            label="Kata Sandi Awal"
            type="password"
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            placeholder="Minimal 8 karakter"
            required
          />

          <Select
            label="Peran / Role"
            value={formData.role}
            onValueChange={(val: any) => setFormData({ ...formData, role: val })}
            options={[
              { value: "noc", label: "NOC Administrator (Akses Penuh & System Update)" },
              { value: "owner", label: "Owner (Akses Penuh & Manajemen)" },
              { value: "admin", label: "Administrator (Pantau Tiket & Chat)" },
              { value: "agent", label: "Teknisi (Support Staff)" },
              { value: "user", label: "Pelapor (Pengguna)" },
            ]}
          />

          {departments.length > 0 && (
            <Select
              label="Departemen"
              value={formData.departmentId || "none"}
              onValueChange={(val) => setFormData({ ...formData, departmentId: val === "none" ? "" : val })}
              options={[
                { value: "none", label: "Tidak Ada" },
                ...departments.map((d) => ({ value: d.id, label: d.name })),
              ]}
            />
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isSaving}
              leftIcon={<Plus className="h-3.5 w-3.5" />}
            >
              Buat Akun
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit User Modal */}
      <Modal
        open={editModalOpen}
        onOpenChange={setEditModalOpen}
        title="Edit Data Pengguna"
        description="Perbarui foto profil, informasi peran, atau departemen akun"
      >
        <form onSubmit={handleUpdateUser} className="space-y-4 pt-2">
          {/* Avatar Section */}
          <div className="flex items-center gap-3 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <Avatar
              name={selectedUser?.name || "User"}
              src={selectedUser?.avatarUrl}
              size="lg"
              className="h-12 w-12 text-sm border border-zinc-200 dark:border-zinc-800"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Foto Profil Pengguna
              </p>
              <p className="text-[10px] text-zinc-500">JPG, PNG, WEBP (Maks 5MB)</p>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                id="edit-user-avatar"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file || !selectedUser) return;
                  if (file.size > 5 * 1024 * 1024) {
                    toast.error("Ukuran foto maksimal 5MB");
                    return;
                  }
                  const formData = new FormData();
                  formData.append("file", file);
                  formData.append("userId", selectedUser.id);
                  try {
                    const res = await apiFetch("/api/users/avatar", {
                      method: "POST",
                      body: formData,
                    });
                    if (!res.ok) throw new Error("Gagal mengunggah foto profil");
                    const data = await res.json();
                    setSelectedUser((prev: any) => ({ ...prev, avatarUrl: data.avatarUrl }));
                    toast.success("Foto profil pengguna berhasil diperbarui!");
                    fetchUsers();
                  } catch (err: any) {
                    toast.error(err.message || "Gagal mengunggah foto");
                  }
                }}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => document.getElementById("edit-user-avatar")?.click()}
                className="text-xs h-7 px-2"
              >
                Ganti Foto
              </Button>
              {selectedUser?.avatarUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    if (!selectedUser) return;
                    try {
                      const res = await apiFetch(`/api/users/avatar?userId=${selectedUser.id}`, {
                        method: "DELETE",
                      });
                      if (!res.ok) throw new Error("Gagal menghapus foto profil");
                      setSelectedUser((prev: any) => ({ ...prev, avatarUrl: null }));
                      toast.success("Foto profil dihapus");
                      fetchUsers();
                    } catch (err: any) {
                      toast.error(err.message || "Gagal menghapus foto");
                    }
                  }}
                  className="text-xs h-7 px-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  Hapus
                </Button>
              )}
            </div>
          </div>

          <Input
            label="Nama Lengkap"
            value={editFormData.name}
            onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
            placeholder="Budi Santoso"
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Username Login"
              value={editFormData.username}
              onChange={(e) => setEditFormData({ ...editFormData, username: e.target.value })}
              placeholder="Contoh: uqi"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <Input
              label="Nomor Telepon"
              type="tel"
              value={editFormData.phone}
              onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
              placeholder="08xxxxxxxxxx"
            />
          </div>

          <Input
            label="Alamat Email"
            type="email"
            value={editFormData.email}
            onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
            required
          />

          <Input
            label="Reset Kata Sandi Baru (Opsional)"
            type="password"
            value={editFormData.resetPassword}
            onChange={(e) => setEditFormData({ ...editFormData, resetPassword: e.target.value })}
            placeholder="Kosongkan jika tidak ingin mengganti kata sandi (min. 8 karakter)"
            minLength={8}
          />

          <Select
            label="Peran / Role"
            value={editFormData.role}
            onValueChange={(val: any) => setEditFormData({ ...editFormData, role: val })}
            options={[
              { value: "noc", label: "NOC Administrator (Akses Penuh & System Update)" },
              { value: "owner", label: "Owner (Akses Penuh & Manajemen)" },
              { value: "admin", label: "Administrator (Pantau Tiket & Chat)" },
              { value: "agent", label: "Teknisi (Support Staff)" },
              { value: "user", label: "Pelapor (Pengguna)" },
            ]}
          />

          <Select
            label="Departemen"
            value={editFormData.departmentId || "none"}
            onValueChange={(val) => setEditFormData({ ...editFormData, departmentId: val === "none" ? "" : val })}
            options={[
              { value: "none", label: "Tidak Ada" },
              ...departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
          />

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isSaving}
            >
              Simpan Perubahan
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
