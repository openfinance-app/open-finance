package org.openfinance.service.impl;

import java.time.LocalDateTime;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.AIConversation;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.AIConversationRepository;
import org.openfinance.service.AIConversationWriter;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class AIConversationWriterImpl implements AIConversationWriter {
    private final AIConversationRepository repository;
    private final org.openfinance.config.EncryptionProperties encryptionProperties;

    @Override
    @Transactional
    public AIConversation save(AIConversation conversation) {
        if (encryptionProperties.isEnabled()
                && org.openfinance.security.EncryptionContext.getKey() == null) {
            throw new org.springframework.security.access.AccessDeniedException(
                    "Encryption session required");
        }
        if (conversation.getId() == null) return repository.saveAndFlush(conversation);
        int written =
                repository.updateIfCurrent(
                        conversation.getId(),
                        conversation.getUserId(),
                        conversation.getVersion(),
                        conversation.getMessages(),
                        conversation.getTitle(),
                        LocalDateTime.now());
        AIConversation stored =
                repository
                        .findByIdAndUser_Id(conversation.getId(), conversation.getUserId())
                        .orElseThrow(() -> new ResourceNotFoundException("Conversation not found"));
        if (written != 1)
            throw new OptimisticLockingFailureException("Conversation changed during inference");
        return stored;
    }
}
