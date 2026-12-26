import { QueryError } from '@/components/ui/QueryError';
import { Alert } from '@/components/ui/Alert';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { LinkedText } from '@/components/ui/LinkedText';
/**
 * BackupPage Component
 * Task 12.5.6: Create BackupPage component
 *
 * Main page for managing database backups and restore operations
 * Requirements: REQ-2.14.2 (Data Backup & Restore)
 */
import { useState } from 'react';
import { Download, RefreshCw, Trash2, Upload, Database, Clock, AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale } from '@/context/LocaleContext';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useAuthContext } from '@/context/AuthContext';
import apiClient from '@/services/apiClient';
import type { User, UserSettings } from '@/types/user';
import { Button } from '@/components/ui/Button';
import { buttonStyles } from '@/components/ui/button-styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { Badge } from '@/components/ui/Badge';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import {
  useListBackups,
  useCreateBackup,
  useRestoreBackup,
  useUploadAndRestoreBackup,
  useDeleteBackup,
  useDownloadBackup,
} from '@/hooks/useBackup';
import type { BackupResponse, BackupStatus, BackupType } from '@/types/backup';

export default function BackupPage() {
  const { t } = useTranslation('backup');
  const { setLocale } = useLocale();
  const { dateTime: formatDate } = useDateFormatter();
  const { user, updateUser } = useAuthContext();
  const queryClient = useQueryClient();
  useDocumentTitle(t('title'));

  // State management
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
  const [backupDescription, setBackupDescription] = useState('');
  const [masterPassword, setMasterPassword] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deletingBackup, setDeletingBackup] = useState<BackupResponse | null>(null);
  const [restoringBackup, setRestoringBackup] = useState<BackupResponse | null>(null);

  // API hooks
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; success: boolean } | null>(null);
  const [downloadErrorId, setDownloadErrorId] = useState<number | null>(null);
  const { data: backups, isLoading, error, refetch, isFetching } = useListBackups();
  const createBackup = useCreateBackup();
  const restoreBackup = useRestoreBackup();
  const uploadAndRestore = useUploadAndRestoreBackup();
  const deleteBackup = useDeleteBackup();
  const downloadBackup = useDownloadBackup();

  const passwordField = (
    <div className="space-y-2 py-3">
      <Input
        id="backup-master-password"
        label={t('masterPassword.label')}
        helperText={t('masterPassword.help')}
        type="password"
        autoComplete="off"
        value={masterPassword}
        onChange={event => setMasterPassword(event.target.value)}
      />
    </div>
  );

  // Handlers
  const refreshRestoredPreferences = async () => {
    try {
      const [profile, settings] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: ['user', 'profile'],
          queryFn: async () => (await apiClient.get<User>('/users/me')).data,
        }),
        queryClient.fetchQuery({
          queryKey: ['user', 'settings', user?.id],
          queryFn: async () => (await apiClient.get<UserSettings>('/users/me/settings')).data,
        }),
      ]);
      updateUser({
        baseCurrency: profile.baseCurrency,
        profileImage: profile.profileImage ?? null,
      });
      if (settings.language) await setLocale(settings.language);
    } catch {
      // The restore committed successfully even if refreshing the view fails.
      setNotice({ message: t('alerts.restoreRefreshFailed'), success: false });
      return;
    }
    setNotice({ message: t('alerts.restoreSuccess'), success: true });
  };

  const handleCreateBackup = async () => {
    if (createBackup.isPending) return;
    setDialogError(null);
    setNotice(null);
    try {
      await createBackup.mutateAsync(backupDescription || undefined);
      setIsCreateDialogOpen(false);
      setBackupDescription('');
    } catch {
      setDialogError(t('alerts.createFailed'));
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoringBackup) return;

    if (restoreBackup.isPending) return;
    setDialogError(null);
    setNotice(null);
    try {
      await restoreBackup.mutateAsync({
        backupId: restoringBackup.id,
        masterPassword: masterPassword || undefined,
      });
      setMasterPassword('');
      setRestoringBackup(null);
      await refreshRestoredPreferences();
    } catch {
      setDialogError(t('alerts.restoreFailed'));
    }
  };

  const handleUploadAndRestore = async () => {
    if (!selectedFile) return;

    if (uploadAndRestore.isPending) return;
    setDialogError(null);
    setNotice(null);
    try {
      await uploadAndRestore.mutateAsync({
        file: selectedFile,
        masterPassword: masterPassword || undefined,
      });
      setMasterPassword('');
      setIsUploadDialogOpen(false);
      setSelectedFile(null);
      await refreshRestoredPreferences();
    } catch {
      setDialogError(t('alerts.restoreFailed'));
    }
  };

  const handleDeleteBackup = async () => {
    if (!deletingBackup) return;

    if (deleteBackup.isPending) return;
    setDialogError(null);
    setNotice(null);
    try {
      await deleteBackup.mutateAsync(deletingBackup.id);
      setDeletingBackup(null);
    } catch {
      setDialogError(t('common:errors.deleteFailed'));
    }
  };

  const handleDownloadBackup = async (backup: BackupResponse) => {
    if (downloadBackup.isPending) return;
    setDownloadErrorId(null);
    setNotice(null);
    try {
      await downloadBackup.mutateAsync({ backupId: backup.id, filename: backup.filename });
    } catch {
      setDownloadErrorId(backup.id);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setSelectedFile(null);
    setDialogError(null);
    if (file) {
      // Validate file extension
      if (!file.name.endsWith('.ofbak')) {
        e.target.value = '';
        setDialogError(t('alerts.invalidFileType'));
        return;
      }
      // Validate file size (max 100 MB)
      const maxSize = 100 * 1024 * 1024; // 100 MB
      if (file.size > maxSize) {
        e.target.value = '';
        setDialogError(t('alerts.fileTooLarge'));
        return;
      }
      setSelectedFile(file);
    }
  };

  const handleUploadDialogChange = (open: boolean) => {
    if (!open && uploadAndRestore.isPending) return;
    setDialogError(null);
    setIsUploadDialogOpen(open);
    if (!open) {
      setMasterPassword('');
      setSelectedFile(null);
    }
  };

  // Helper functions
  const getStatusBadge = (status: BackupStatus) => {
    switch (status) {
      case 'COMPLETED':
        return <Badge variant="success">{t('status.completed')}</Badge>;
      case 'FAILED':
        return <Badge variant="error">{t('status.failed')}</Badge>;
      case 'IN_PROGRESS':
        return <Badge variant="warning">{t('status.inProgress')}</Badge>;
      case 'PENDING':
        return <Badge variant="default">{t('status.pending')}</Badge>;
      default:
        return <Badge variant="default">{status}</Badge>;
    }
  };

  const getTypeBadge = (type: BackupType) => {
    switch (type) {
      case 'MANUAL':
        return <Badge variant="info">{t('type.manual')}</Badge>;
      case 'AUTOMATIC':
        return <Badge variant="success">{t('type.automatic')}</Badge>;
      default:
        return <Badge variant="default">{type}</Badge>;
    }
  };

  const handleCreateDialogChange = (open: boolean) => {
    if (!open && createBackup.isPending) return;
    setDialogError(null);
    setIsCreateDialogOpen(open);
    if (!open) setBackupDescription('');
  };

  return (
    <div className="xl:p-8">
      {/* Header */}
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button variant="outline" onClick={() => handleUploadDialogChange(true)}>
              <Upload className="h-4 w-4 mr-2" />
              {t('uploadBackup')}
            </Button>
            <Button variant="primary" onClick={() => handleCreateDialogChange(true)}>
              <Database className="h-4 w-4 mr-2" />
              {t('createBackup')}
            </Button>
          </>
        }
      />

      {notice && (
        <Alert
          className="mb-4"
          role={notice.success ? 'status' : 'alert'}
          variant={notice.success ? 'success' : 'warning'}
        >
          {notice.message}
        </Alert>
      )}
      {error && <QueryError message={t('loadError')} onRetry={refetch} retrying={isFetching} />}
      {/* Loading State */}
      {isLoading && (
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-20" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!error && !isLoading && backups && backups.length === 0 && (
        <EmptyState
          title={t('empty.noBackups')}
          description={t('empty.description')}
          action={{
            label: t('empty.createCta'),
            onClick: () => handleCreateDialogChange(true),
          }}
        />
      )}

      {/* Backups Table */}
      {!error && !isLoading && backups && backups.length > 0 && (
        <div className="bg-card rounded-lg border border-border overflow-x-auto">
          <table className="finance-table w-full min-w-[640px]">
            <thead className="bg-muted/50">
              <tr>
                <th scope="col" className="px-6 text-left">
                  {t('table.filename')}
                </th>
                <th scope="col" className="px-6 text-left">
                  {t('table.size')}
                </th>
                <th scope="col" className="px-6 text-left">
                  {t('table.date')}
                </th>
                <th scope="col" className="px-6 text-left">
                  {t('table.type')}
                </th>
                <th scope="col" className="px-6 text-left">
                  {t('table.status')}
                </th>
                <th scope="col" className="sticky right-0 bg-surface-elevated px-2 text-center">
                  {t('table.actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {backups.map(backup => (
                <tr key={backup.id} className="record-item hover:bg-muted/30 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-foreground">{backup.filename}</span>
                      {backup.description && (
                        <span className="text-xs text-muted-foreground mt-1">
                          <LinkedText text={backup.description} />
                        </span>
                      )}
                      {downloadErrorId === backup.id && (
                        <p role="alert" className="mt-1 text-sm text-error">
                          {t('alerts.downloadFailed')}
                        </p>
                      )}
                      {backup.errorMessage && (
                        <div className="flex items-center gap-1 mt-1 text-xs text-error">
                          <AlertCircle className="h-3 w-3" />
                          {t('alerts.createFailed')}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-muted-foreground">
                    {backup.formattedFileSize}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Clock className="h-4 w-4" />
                      {formatDate(backup.createdAt)}
                    </div>
                  </td>
                  <td className="px-6 py-4">{getTypeBadge(backup.backupType)}</td>
                  <td className="px-6 py-4">{getStatusBadge(backup.status)}</td>
                  <td className="sticky right-0 bg-surface px-2 py-2 text-center">
                    <div className="flex justify-center">
                      <RecordActionsMenu
                        name={backup.filename}
                        actions={[
                          {
                            label: t('actions.download'),
                            icon: Download,
                            onSelect: () => handleDownloadBackup(backup),
                            disabled: backup.status !== 'COMPLETED' || downloadBackup.isPending,
                          },
                          {
                            label: t('actions.restore'),
                            icon: RefreshCw,
                            onSelect: () => {
                              setDialogError(null);
                              setRestoringBackup(backup);
                            },
                            disabled: backup.status !== 'COMPLETED',
                          },
                          {
                            label: t('actions.delete'),
                            icon: Trash2,
                            onSelect: () => {
                              setDialogError(null);
                              setDeletingBackup(backup);
                            },
                            destructive: true,
                          },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Backup Dialog */}
      <Dialog open={isCreateDialogOpen} onOpenChange={handleCreateDialogChange}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t('createDialog.title')}</DialogTitle>
            <DialogDescription>{t('createDialog.description')}</DialogDescription>
          </DialogHeader>
          <div>
            <Input
              label={t('createDialog.descriptionLabel')}
              value={backupDescription}
              onChange={e => setBackupDescription(e.target.value)}
              placeholder={t('createDialog.descriptionPlaceholder')}
              maxLength={200}
            />
            <LinkedText text={backupDescription} linksOnly />
          </div>
          {dialogError && (
            <p role="alert" className="text-sm text-error">
              {dialogError}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setIsCreateDialogOpen(false);
                setBackupDescription('');
              }}
              disabled={createBackup.isPending}
            >
              {t('createDialog.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={handleCreateBackup}
              disabled={createBackup.isPending}
            >
              {createBackup.isPending ? t('createDialog.creating') : t('createDialog.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload Backup Dialog */}
      <Dialog open={isUploadDialogOpen} onOpenChange={handleUploadDialogChange}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t('uploadDialog.title')}</DialogTitle>
            <DialogDescription>{t('uploadDialog.description')}</DialogDescription>
          </DialogHeader>
          <div>
            <div>
              <input
                type="file"
                accept=".ofbak"
                onChange={handleFileSelect}
                className="peer sr-only"
                aria-labelledby="backup-file-name"
                aria-describedby="backup-file-restriction"
                id="backup-file-input"
              />
              <label
                htmlFor="backup-file-input"
                className={buttonStyles({
                  variant: 'outline',
                  className:
                    'w-full cursor-pointer flex-col gap-2 border-dashed p-4 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary',
                })}
              >
                <Upload className="size-6 text-text-secondary" aria-hidden="true" />
                <span id="backup-file-name" className="max-w-full text-sm text-foreground">
                  {selectedFile ? selectedFile.name : t('uploadDialog.selectFile')}
                </span>
                <span
                  id="backup-file-restriction"
                  className="text-xs font-normal text-text-secondary"
                >
                  {t('uploadDialog.fileRestriction')}
                </span>
              </label>
            </div>
            <div className="mt-4 p-3 bg-warning/10 border border-warning/20 rounded-lg">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 text-warning mt-0.5 flex-shrink-0" />
                <p id="backup-restore-warning" className="text-xs text-warning">
                  {t('uploadDialog.warning')}
                </p>
              </div>
            </div>
          </div>
          {passwordField}
          {dialogError && (
            <p role="alert" className="text-sm text-error">
              {dialogError}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => handleUploadDialogChange(false)}
              disabled={uploadAndRestore.isPending}
            >
              {t('uploadDialog.cancel')}
            </Button>
            <Button
              variant="danger"
              aria-describedby="backup-restore-warning"
              onClick={handleUploadAndRestore}
              disabled={!selectedFile || uploadAndRestore.isPending}
            >
              {uploadAndRestore.isPending ? t('uploadDialog.restoring') : t('uploadDialog.upload')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Restore Confirmation Dialog */}
      <ConfirmationDialog
        open={!!restoringBackup}
        onOpenChange={open => {
          if (!open) {
            setRestoringBackup(null);
            setMasterPassword('');
          }
        }}
        onConfirm={handleRestoreBackup}
        error={dialogError}
        title={t('restoreDialog.title')}
        description={t('restoreDialog.description', {
          date: restoringBackup ? formatDate(restoringBackup.createdAt) : '',
        })}
        confirmText={t('restoreDialog.confirmText')}
        variant="danger"
        loading={restoreBackup.isPending}
      >
        {passwordField}
      </ConfirmationDialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!deletingBackup}
        onOpenChange={open => !open && setDeletingBackup(null)}
        onConfirm={handleDeleteBackup}
        error={dialogError}
        title={t('deleteDialog.title')}
        description={t('deleteDialog.description', { filename: deletingBackup?.filename })}
        confirmText={t('deleteDialog.confirmText')}
        variant="danger"
        loading={deleteBackup.isPending}
      />
    </div>
  );
}
