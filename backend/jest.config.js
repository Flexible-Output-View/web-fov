export default {
    testEnvironment: 'node',
    coverageDirectory: './coverage',
    collectCoverageFrom: [
        'src/**/*.js',
        'src/**/*.mjs',
        // src/index.js is the process entrypoint: it connects to PostgreSQL,
        // starts the media server and calls listen() at import time, so it is
        // exercised by the integration workflows (fov-integration-test.yml,
        // postgres.integration.test.js) instead of unit coverage.
        '!src/index.js',
        '!**/node_modules/**'
    ],
    coverageThreshold: {
        global: {
            branches: 80,
            functions: 80,
            lines: 80,
            statements: 80
        }
    },
    testMatch: [
        '**/__tests__/**/*.test.js',
        '**/src/**/*.test.js'
    ]
};
