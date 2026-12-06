import { YantraAuth } from '../auth/yantraAuth';

export type StorageTarget = 'local' | 'google-drive' | 'onedrive';

export interface StorageLocation {
  target: StorageTarget;
  folderName: string; // e.g., "YantraVault" or "Saar_Notes"
}

export interface StoredFileMeta {
  name: string;
  updatedAt?: string;
}

export class YantraStorage {
  private auth: YantraAuth;

  constructor(auth: YantraAuth) {
    this.auth = auth;
  }

  private localKey(folderName: string, fileName: string): string {
    return `yantra_fs::${folderName.trim() || 'YantraVault'}::${fileName}`;
  }

  async saveText(loc: StorageLocation, fileName: string, content: string): Promise<void> {
    const folder = loc.folderName.trim() || 'YantraVault';
    if (loc.target === 'local') {
      localStorage.setItem(this.localKey(folder, fileName), content);
      return;
    }
    if (loc.target === 'google-drive') {
      await this.saveToGoogleDrive(folder, fileName, content);
      return;
    }
    await this.saveToOneDrive(folder, fileName, content);
  }

  async readText(loc: StorageLocation, fileName: string): Promise<string | null> {
    const folder = loc.folderName.trim() || 'YantraVault';
    if (loc.target === 'local') {
      return localStorage.getItem(this.localKey(folder, fileName));
    }
    if (loc.target === 'google-drive') {
      return this.readFromGoogleDrive(folder, fileName);
    }
    return this.readFromOneDrive(folder, fileName);
  }

  async listFiles(loc: StorageLocation): Promise<StoredFileMeta[]> {
    const folder = loc.folderName.trim() || 'YantraVault';
    if (loc.target === 'local') {
      const prefix = `yantra_fs::${folder}::`;
      const results: StoredFileMeta[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) {
          results.push({ name: k.slice(prefix.length) });
        }
      }
      return results;
    }
    if (loc.target === 'google-drive') {
      return this.listGoogleDrive(folder);
    }
    return this.listOneDrive(folder);
  }

  // --- Google Drive REST Helpers ---
  private async requireToken(provider: 'google' | 'microsoft'): Promise<string> {
    const token = await this.auth.getCloudAccessToken(provider);
    if (!token) throw new Error(`Not signed in to ${provider === 'google' ? 'Google Drive' : 'OneDrive'}.`);
    return token;
  }

  private async ensureGDriveFolder(token: string, folderName: string): Promise<string> {
    const q = encodeURIComponent(
      `mimeType='application/vnd.google-apps.folder' and name='${folderName.replace(/'/g, "\\'")}' and trashed=false`
    );
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (json.files?.[0]?.id) return json.files[0].id;

    const create = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder' }),
    });
    const created = await create.json();
    if (!created.id) throw new Error('Failed to create Google Drive folder.');
    return created.id;
  }

  private async saveToGoogleDrive(folderName: string, fileName: string, content: string): Promise<void> {
    const token = await this.requireToken('google');
    const folderId = await this.ensureGDriveFolder(token, folderName);
    const q = encodeURIComponent(`'${folderId}' in parents and name='${fileName.replace(/'/g, "\\'")}' and trashed=false`);
    const findRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const existingId = (await findRes.json()).files?.[0]?.id;

    if (existingId) {
      await fetch(`https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: content,
      });
      return;
    }

    const boundary = 'yantra_boundary_2026';
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: fileName, parents: [folderId] }) +
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
      content +
      `\r\n--${boundary}--`;

    await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
  }

  private async readFromGoogleDrive(folderName: string, fileName: string): Promise<string | null> {
    const token = await this.requireToken('google');
    const folderId = await this.ensureGDriveFolder(token, folderName);
    const q = encodeURIComponent(`'${folderId}' in parents and name='${fileName.replace(/'/g, "\\'")}' and trashed=false`);
    const findRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const fileId = (await findRes.json()).files?.[0]?.id;
    if (!fileId) return null;

    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return dl.ok ? dl.text() : null;
  }

  private async listGoogleDrive(folderName: string): Promise<StoredFileMeta[]> {
    const token = await this.requireToken('google');
    const folderId = await this.ensureGDriveFolder(token, folderName);
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(name,modifiedTime)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    return (json.files || []).map((f: { name: string; modifiedTime?: string }) => ({
      name: f.name,
      updatedAt: f.modifiedTime,
    }));
  }

  // --- OneDrive (Microsoft Graph) Helpers ---
  private async saveToOneDrive(folderName: string, fileName: string, content: string): Promise<void> {
    const token = await this.requireToken('microsoft');
    const path = encodeURIComponent(`${folderName}/${fileName}`);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${path}:/content`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: content,
    });
    if (!res.ok) throw new Error(`OneDrive save failed (${res.status}).`);
  }

  private async readFromOneDrive(folderName: string, fileName: string): Promise<string | null> {
    const token = await this.requireToken('microsoft');
    const path = encodeURIComponent(`${folderName}/${fileName}`);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${path}:/content`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`OneDrive read failed (${res.status}).`);
    return res.text();
  }

  private async listOneDrive(folderName: string): Promise<StoredFileMeta[]> {
    const token = await this.requireToken('microsoft');
    const path = encodeURIComponent(folderName);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${path}:/children`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return [];
    const json = await res.json();
    return (json.value || []).map((f: { name: string; lastModifiedDateTime?: string }) => ({
      name: f.name,
      updatedAt: f.lastModifiedDateTime,
    }));
  }
}
