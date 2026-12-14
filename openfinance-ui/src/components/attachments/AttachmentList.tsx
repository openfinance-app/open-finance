import { Badge } from '@/components/ui/Badge';
import { useTranslation } from 'react-i18next';
import { LinkedText } from '@/components/ui/LinkedText';
/**
 * AttachmentList Component
 * Task 12.1.11: Create AttachmentList component
 * Task 12.1.14: Add image preview modal
 *
 * Display list of attachments with download/delete functionality and image preview
 */
import { useState } from 'react';
import { Download, Trash2, FileText, File, Table, Loader2, Eye } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { ImagePreviewModal } from '@/components/attachments/ImagePreviewModal';
import { useAttachments, useDownloadAttachment, useDeleteAttachment } from '@/hooks/useAttachments';
import { type Attachment, type AttachmentEntityType } from '@/types/attachment';
import { useRelativeDateFormatter } from '@/utils/date';
import { cn } from '@/lib/utils';

interface AttachmentListProps {
  entityType: AttachmentEntityType;
  entityId: number;
  className?: string;
  showUploadDate?: boolean;
}

export function AttachmentList({
  entityType,
  entityId,
  className,
  showUploadDate = true,
}: AttachmentListProps) {
  const { t } = useTranslation('common');
  const relativeDate = useRelativeDateFormatter();
  const { data: attachments, isLoading } = useAttachments({ entityType, entityId });
  const { downloadAttachment, isDownloading } = useDownloadAttachment();
  const { mutate: deleteAttachment, isPending: isDeleting } = useDeleteAttachment();

  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [attachmentToDelete, setAttachmentToDelete] = useState<Attachment | null>(null);
  const [imagePreviewOpen, setImagePreviewOpen] = useState(false);
  const [previewImageIndex, setPreviewImageIndex] = useState(0);

  // Filter only image attachments for preview modal
  const imageAttachments = attachments?.filter(a => a.image) || [];

  const getFileIcon = (attachment: Attachment) => {
    if (attachment.image) return Eye;
    if (attachment.pdf) return FileText;
    if (attachment.fileType.includes('word')) return FileText;
    if (attachment.fileType.includes('excel') || attachment.fileType.includes('spreadsheet'))
      return Table;
    if (attachment.fileType.includes('csv')) return Table;
    return File;
  };

  const handleDownload = async (attachment: Attachment) => {
    try {
      setDownloadingId(attachment.id);
      await downloadAttachment(attachment.id, attachment.fileName);
    } catch (error) {
      console.error('Download failed:', error);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteClick = (attachment: Attachment) => {
    setAttachmentToDelete(attachment);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = () => {
    if (attachmentToDelete) {
      deleteAttachment(attachmentToDelete.id);
      setDeleteDialogOpen(false);
      setAttachmentToDelete(null);
    }
  };

  const handleImageClick = (attachment: Attachment) => {
    if (!attachment.image) return;

    const imageIndex = imageAttachments.findIndex(img => img.id === attachment.id);
    if (imageIndex !== -1) {
      setPreviewImageIndex(imageIndex);
      setImagePreviewOpen(true);
    }
  };

  if (isLoading) {
    return (
      <Card className={cn('p-6', className)}>
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-8 w-8 animate-spin text-text-muted" />
        </div>
      </Card>
    );
  }

  if (!attachments || attachments.length === 0) {
    return null;
  }

  return (
    <>
      <Card className={cn('p-6', className)}>
        <div className="space-y-2">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-medium">
              {t('attachments.title', { count: attachments.length })}
            </h3>
          </div>

          <div className="space-y-2">
            {attachments.map(attachment => {
              const Icon = getFileIcon(attachment);
              const isDownloadingThis = downloadingId === attachment.id;

              return (
                <div
                  key={attachment.id}
                  className="flex items-center gap-2 rounded-lg bg-surface-elevated p-2 md:gap-3 md:p-3"
                >
                  <div className="min-w-0 flex-1">
                    {attachment.image ? (
                      <button
                        type="button"
                        className="text-link inline-flex max-w-full items-center gap-2 min-h-6 text-sm font-medium"
                        disabled={isDeleting}
                        aria-label={t('attachments.preview', { name: attachment.fileName })}
                        onClick={() => handleImageClick(attachment)}
                      >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{attachment.fileName}</span>
                      </button>
                    ) : (
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <Icon className="size-4 shrink-0 text-text-secondary" aria-hidden="true" />
                        <span className="truncate">{attachment.fileName}</span>
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                      {(attachment.image || attachment.pdf) && (
                        <Badge size="sm">{attachment.image ? 'Image' : 'PDF'}</Badge>
                      )}
                      <span className="text-xs text-text-secondary">
                        {attachment.formattedFileSize}
                      </span>
                      {showUploadDate && (
                        <>
                          <span className="text-xs text-text-muted">•</span>
                          <span className="text-xs text-text-secondary">
                            {relativeDate(attachment.uploadedAt)}
                          </span>
                        </>
                      )}
                    </div>
                    {attachment.description && (
                      <p className="text-xs text-text-secondary mt-1 truncate">
                        <LinkedText text={attachment.description} />
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      type="button"
                      onClick={() => handleDownload(attachment)}
                      disabled={isDownloadingThis || isDeleting}
                      title={t('download')}
                      aria-label={t('attachments.download', { name: attachment.fileName })}
                      aria-busy={isDownloadingThis}
                    >
                      {isDownloadingThis ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="danger-ghost"
                      size="icon-sm"
                      type="button"
                      onClick={() => handleDeleteClick(attachment)}
                      disabled={isDownloading || isDeleting}
                      title={t('delete')}
                      aria-label={t('attachments.delete', { name: attachment.fileName })}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Image preview modal */}
      {imageAttachments.length > 0 && (
        <ImagePreviewModal
          images={imageAttachments}
          initialIndex={previewImageIndex}
          open={imagePreviewOpen}
          onClose={() => setImagePreviewOpen(false)}
        />
      )}

      {/* Delete confirmation dialog */}
      <ConfirmationDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={handleDeleteConfirm}
        title={t('attachments.deleteTitle')}
        description={t('attachments.deleteConfirmation', {
          name: attachmentToDelete?.fileName ?? '',
        })}
        confirmText={t('delete')}
        variant="danger"
      />
    </>
  );
}
