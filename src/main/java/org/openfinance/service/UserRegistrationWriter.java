package org.openfinance.service;

import lombok.RequiredArgsConstructor;
import org.openfinance.dto.UserResponse;
import org.openfinance.entity.User;
import org.openfinance.mapper.UserMapper;
import org.openfinance.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Insert first so SQLite acquires its write lock without upgrading an old read snapshot. */
@Service
@RequiredArgsConstructor
class UserRegistrationWriter {
    private final UserRepository userRepository;
    private final CategorySeeder categorySeeder;
    private final PayeeSeeder payeeSeeder;
    private final UserMapper userMapper;

    @Transactional
    public UserResponse insert(User user, boolean skipSeeding) {
        User saved = userRepository.save(user);
        if (!skipSeeding) {
            categorySeeder.seedDefaultCategories(saved.getId());
            payeeSeeder.seedDefaultPayees(saved.getId());
        }
        return userMapper.toResponse(saved);
    }
}
