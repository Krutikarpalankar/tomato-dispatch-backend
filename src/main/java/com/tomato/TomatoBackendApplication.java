
package com.tomato;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableAsync;
@SpringBootApplication
@EnableAsync
public class TomatoBackendApplication {

    public static void main(String[] args) {
        SpringApplication.run(TomatoBackendApplication.class, args);
    }
}
