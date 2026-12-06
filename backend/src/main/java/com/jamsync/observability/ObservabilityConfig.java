package com.jamsync.observability;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.TaskDecorator;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import java.util.concurrent.Executor;

/**
 * Configures MDC context propagation across Spring async execution threads.
 */
@Configuration
public class ObservabilityConfig {

    @Bean
    public TaskDecorator mdcTaskDecorator() {
        return new ObservabilityContext.MdcTaskDecorator();
    }

    @Bean(name = "applicationTaskExecutor")
    public Executor applicationTaskExecutor(TaskDecorator mdcTaskDecorator) {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(8);
        executor.setQueueCapacity(100);
        executor.setThreadNamePrefix("jamsync-async-");
        executor.setTaskDecorator(mdcTaskDecorator);
        executor.initialize();
        return executor;
    }
}
