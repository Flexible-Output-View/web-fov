const errorResponse = {
    type: 'object',
    properties: {
        error: { type: 'string' }
    }
};

const swaggerDocument = {
    openapi: '3.0.3',
    info: {
        title: 'FOV Backend API',
        version: '0.1.0',
        description: 'HTTP API for categories, streams, users, Twitch data, and FFmpeg stream control.'
    },
    servers: [{ url: '/', description: 'Current server' }],
    tags: [
        { name: 'Health' },
        { name: 'Categories' },
        { name: 'Streams' },
        { name: 'Users' },
        { name: 'Auth' },
        { name: 'Chat' },
        { name: 'Twitch' },
        { name: 'FFmpeg' }
    ],
    paths: {
        '/': {
            get: {
                tags: ['Health'],
                summary: 'Check that the backend is running',
                responses: { 200: { description: 'Backend status' } }
            }
        },
        '/api': {
            get: {
                tags: ['Health'],
                summary: 'Check that the API is available',
                responses: { 200: { description: 'API status' } }
            }
        },
        '/api/health': {
            get: {
                tags: ['Health'],
                summary: 'Check that the backend and the database answer',
                responses: {
                    200: { description: 'Backend and database up' },
                    503: { description: 'Database down or not answering within 2s' }
                }
            }
        },
        '/api/categories': {
            get: {
                tags: ['Categories'],
                summary: 'List categories ordered by viewer count',
                responses: {
                    200: { description: 'Category list' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/categories/{id}': {
            get: {
                tags: ['Categories'],
                summary: 'Get a category by ID',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                responses: {
                    200: { description: 'Category' },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams': {
            get: {
                tags: ['Streams'],
                summary: 'List streams ordered by viewer count',
                responses: {
                    200: { description: 'Stream list' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/available': {
            get: {
                tags: ['Streams'],
                summary: 'List streams with available HLS tracks',
                responses: {
                    200: { description: 'Available streams' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/{id}': {
            get: {
                tags: ['Streams'],
                summary: 'Get a stream by ID',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                responses: {
                    200: { description: 'Stream' },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/{id}/hls': {
            get: {
                tags: ['Streams'],
                summary: 'Get the HLS playlist URL for a stream',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                responses: { 200: { description: 'HLS URL' } }
            }
        },
        '/api/streams/{id}/viewers/heartbeat': {
            post: {
                tags: ['Streams'],
                summary: 'Report viewer presence and get the live viewer count',
                description: 'Keeps the in-memory presence registry up to date. A valid bearer token marks the viewer as authenticated; anonymous viewers are counted too. The updated count is broadcast to the stream room as a viewer-count Socket.IO event.',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/ViewerHeartbeatRequest' } } }
                },
                responses: {
                    200: {
                        description: 'Live viewer count',
                        content: { 'application/json': { schema: { $ref: '#/components/schemas/ViewerCount' } } }
                    },
                    400: { $ref: '#/components/responses/BadRequest' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/{id}/viewers/leave': {
            post: {
                tags: ['Streams'],
                summary: 'Remove a viewer from the live count',
                description: 'Called when a viewer leaves the stream page (or via sendBeacon on tab close).',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/ViewerHeartbeatRequest' } } }
                },
                responses: {
                    204: { description: 'Viewer removed' },
                    400: { $ref: '#/components/responses/BadRequest' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/{id}/live': {
            get: {
                tags: ['Streams'],
                summary: 'Get one live stream with its HLS tracks',
                description: 'Direct-link lookup. Public and unlisted streams are readable by anyone; private streams are only returned to their authenticated owner.',
                parameters: [{ $ref: '#/components/parameters/Id' }],
                responses: {
                    200: { description: 'Live stream with tracks' },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/me': {
            get: {
                tags: ['Streams'],
                summary: 'Get the authenticated user stream configuration',
                description: 'Creates the configuration and the stream key on first access. The key is only returned to its owner.',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: { description: 'Stream configuration', content: { 'application/json': { schema: { $ref: '#/components/schemas/StreamSettings' } } } },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            },
            put: {
                tags: ['Streams'],
                summary: 'Update the authenticated user stream configuration',
                description: 'Partial update: only the provided properties are changed. The stream key cannot be set by the client.',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateStreamSettingsRequest' } } }
                },
                responses: {
                    200: { description: 'Updated stream configuration', content: { 'application/json': { schema: { $ref: '#/components/schemas/StreamSettings' } } } },
                    400: { description: 'Validation error' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/me/stream-key': {
            get: {
                tags: ['Streams'],
                summary: 'Retrieve the authenticated user stream key',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: { description: 'Stream key and ingest identity', content: { 'application/json': { schema: { $ref: '#/components/schemas/StreamKey' } } } },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/streams/me/stream-key/rotate': {
            post: {
                tags: ['Streams'],
                summary: 'Rotate the authenticated user stream key',
                description: 'Replaces the key immediately. The previous key stops working for new ingest registrations.',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: { description: 'New stream key', content: { 'application/json': { schema: { $ref: '#/components/schemas/StreamKey' } } } },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users/me/following': {
            get: {
                tags: ['Users'],
                summary: 'List the users followed by the authenticated user',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: {
                        description: 'Followed users',
                        content: {
                            'application/json': {
                                schema: { type: 'array', items: { $ref: '#/components/schemas/UserProfile' } }
                            }
                        }
                    },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users/me': {
            get: {
                tags: ['Users'],
                summary: 'Get the authenticated user profile',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: { description: 'Own profile', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserProfile' } } } },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            },
            put: {
                tags: ['Users'],
                summary: 'Update the authenticated user public profile',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateProfileRequest' } } }
                },
                responses: {
                    200: { description: 'Updated profile', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserProfile' } } } },
                    400: { description: 'Validation error' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            },
            delete: {
                tags: ['Users'],
                summary: 'Permanently delete the authenticated user account',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/DeleteAccountRequest' } } }
                },
                responses: {
                    200: { description: 'Account deleted' },
                    400: { description: 'Validation error or incorrect password' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users/me/password': {
            put: {
                tags: ['Users'],
                summary: 'Change the authenticated user password',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/ChangePasswordRequest' } } }
                },
                responses: {
                    200: { description: 'Password updated' },
                    400: { description: 'Validation error' },
                    401: { description: 'Current password is incorrect' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users/{username}/follow': {
            post: {
                tags: ['Users'],
                summary: 'Follow a user',
                security: [{ bearerAuth: [] }],
                parameters: [{ $ref: '#/components/parameters/Username' }],
                responses: {
                    200: { description: 'Now following', content: { 'application/json': { schema: { $ref: '#/components/schemas/FollowResponse' } } } },
                    400: { description: 'Cannot follow yourself' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            },
            delete: {
                tags: ['Users'],
                summary: 'Unfollow a user',
                security: [{ bearerAuth: [] }],
                parameters: [{ $ref: '#/components/parameters/Username' }],
                responses: {
                    200: { description: 'No longer following', content: { 'application/json': { schema: { $ref: '#/components/schemas/FollowResponse' } } } },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users': {
            get: {
                tags: ['Users'],
                summary: 'Search users by username',
                description: 'Case-insensitive substring match on the username. Usernames starting with the query come first. Returns at most 5 users, and an empty list when the query is empty or longer than 50 characters.',
                parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string', maxLength: 50 } }],
                responses: {
                    200: {
                        description: 'Matching users',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            username: { type: 'string' },
                                            avatarUrl: { type: 'string' }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/users/{username}': {
            get: {
                tags: ['Users'],
                summary: 'Get a public user profile by username',
                parameters: [{ $ref: '#/components/parameters/Username' }],
                responses: {
                    200: { description: 'Public profile', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserProfile' } } } },
                    404: { $ref: '#/components/responses/NotFound' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/auth/register': {
            post: {
                tags: ['Auth'],
                summary: 'Register a new user',
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } } }
                },
                responses: {
                    201: { description: 'User registered', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
                    400: { description: 'Validation error' },
                    409: { description: 'Username or email already exists' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/auth/login': {
            post: {
                tags: ['Auth'],
                summary: 'Login with username or email',
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } }
                },
                responses: {
                    200: { description: 'Login successful', content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } } },
                    400: { description: 'Validation error' },
                    401: { description: 'Invalid credentials' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/twitch/top-categories': {
            get: {
                tags: ['Twitch'],
                summary: 'Get top Twitch categories',
                parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 30, minimum: 1 } }],
                responses: {
                    200: { description: 'Twitch categories' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/chat/{streamId}': {
            post: {
                tags: ['Chat'],
                summary: 'Send a chat message (authenticated users only, broadcast via Socket.IO, never stored)',
                parameters: [
                    { name: 'streamId', in: 'path', required: true, schema: { type: 'string' } }
                ],
                requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SendChatRequest' } } } },
                responses: {
                    201: { description: 'Message broadcast to connected clients' },
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { description: 'Authentication required' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/ffmpeg/register': {
            post: {
                tags: ['FFmpeg'],
                summary: 'Register an arriving stream and create an SRT listener',
                description: 'The encoder sends the key shown on the configuration page as `streamId`. The key must exist and be active: missing, malformed, unknown, revoked, or legacy arbitrary ids are refused with `401 { "error": "Invalid stream key" }` and no SRT listener is created.',
                requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterStreamRequest' } } } },
                responses: {
                    200: { description: 'Stream registered' },
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    409: { description: 'Stream ID already registered' }
                }
            }
        },
        '/api/ffmpeg/stop': {
            post: {
                tags: ['FFmpeg'],
                summary: 'Stop an FFmpeg stream',
                requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/StopStreamRequest' } } } },
                responses: {
                    200: { description: 'Stop result' },
                    400: { $ref: '#/components/responses/BadRequest' },
                    401: { $ref: '#/components/responses/Unauthorized' },
                    500: { $ref: '#/components/responses/ServerError' }
                }
            }
        },
        '/api/ffmpeg/status': {
            get: {
                tags: ['FFmpeg'],
                summary: 'Get FFmpeg status for all or one stream',
                parameters: [{ name: 'streamId', in: 'query', schema: { type: 'string' } }],
                responses: { 200: { description: 'FFmpeg status' } }
            }
        },
        '/api/hls/{streamId}/{trackId}/playlist.m3u8': {
            get: {
                tags: ['Streams'],
                summary: 'Fetch an HLS playlist',
                parameters: [
                    { name: 'streamId', in: 'path', required: true, schema: { type: 'string' } },
                    { name: 'trackId', in: 'path', required: true, schema: { type: 'string' } }
                ],
                responses: { 200: { description: 'HLS playlist' }, 404: { $ref: '#/components/responses/NotFound' } }
            }
        }
    },
    components: {
        parameters: {
            Id: { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            Username: { name: 'username', in: 'path', required: true, schema: { type: 'string' } }
        },
        schemas: {
            Error: errorResponse,
            RegisterRequest: {
                type: 'object',
                required: ['username', 'email', 'password'],
                properties: {
                    username: { type: 'string', minLength: 3, maxLength: 30 },
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 8 }
                }
            },
            LoginRequest: {
                type: 'object',
                required: ['login', 'password'],
                properties: {
                    login: { type: 'string', description: 'Username or email' },
                    password: { type: 'string' }
                }
            },
            AuthUser: {
                type: 'object',
                properties: {
                    id: { type: 'integer' },
                    username: { type: 'string' },
                    email: { type: 'string', format: 'email' },
                    created_at: { type: 'string', format: 'date-time' }
                }
            },
            AuthResponse: {
                type: 'object',
                properties: {
                    token: { type: 'string' },
                    user: { $ref: '#/components/schemas/AuthUser' }
                }
            },
            SendChatRequest: {
                type: 'object',
                required: ['message'],
                properties: {
                    message: { type: 'string', minLength: 1, maxLength: 500, description: 'Chat message text' }
                }
            },
            ViewerHeartbeatRequest: {
                type: 'object',
                required: ['visitorId'],
                properties: {
                    visitorId: { type: 'string', minLength: 1, maxLength: 120, description: 'Stable per-tab viewer identifier' }
                }
            },
            ViewerCount: {
                type: 'object',
                properties: {
                    streamId: { type: 'string' },
                    total: { type: 'integer', description: 'Authenticated plus anonymous viewers' },
                    authenticated: { type: 'integer', description: 'Viewers with a valid session token' },
                    anonymous: { type: 'integer', description: 'Viewers without a session token' },
                    updatedAt: { type: 'string', format: 'date-time' }
                }
            },
            ChatMessage: {
                type: 'object',
                properties: {
                    id: { type: ['integer', 'string'] },
                    streamId: { type: 'string' },
                    userId: { type: ['integer', 'string'] },
                    username: { type: 'string' },
                    message: { type: 'string' },
                    createdAt: { type: 'string', format: 'date-time' }
                }
            },
            UserProfile: {
                type: 'object',
                properties: {
                    id: { type: 'integer' },
                    username: { type: 'string' },
                    email: { type: 'string', format: 'email', description: 'Only present for the authenticated user' },
                    bio: { type: 'string', maxLength: 300 },
                    avatarUrl: { type: 'string', description: 'Image URL or data URL' },
                    bannerUrl: { type: 'string', description: 'Image URL or data URL' },
                    followersCount: { type: 'integer' },
                    followingCount: { type: 'integer' },
                    isFollowing: { type: 'boolean', description: 'Whether the caller follows this user' }
                }
            },
            UpdateProfileRequest: {
                type: 'object',
                properties: {
                    bio: { type: 'string', maxLength: 300 },
                    avatarUrl: { type: 'string', description: 'Image URL or data URL (max 5 MB)' },
                    bannerUrl: { type: 'string', description: 'Image URL or data URL (max 5 MB)' }
                }
            },
            ChangePasswordRequest: {
                type: 'object',
                required: ['currentPassword', 'newPassword'],
                properties: {
                    currentPassword: { type: 'string' },
                    newPassword: { type: 'string', minLength: 8 }
                }
            },
            DeleteAccountRequest: {
                type: 'object',
                required: ['password'],
                properties: {
                    password: { type: 'string', description: 'Current password, used to confirm the deletion' }
                }
            },
            FollowResponse: {
                type: 'object',
                properties: {
                    following: { type: 'boolean' },
                    followersCount: { type: 'integer', description: 'Updated follower count of the target user' }
                }
            },
            StreamSettings: {
                type: 'object',
                properties: {
                    streamId: { type: 'string', example: 'alice', description: 'Public stream handle (the username) used in `/stream/<username>` URLs' },
                    title: { type: 'string', maxLength: 255 },
                    description: { type: 'string', maxLength: 2000 },
                    visibility: { type: 'string', enum: ['public', 'unlisted', 'private'] },
                    thumbnailUrl: { type: 'string', description: 'Image URL or data URL (max 5 MB)' },
                    categoryId: { type: 'integer', nullable: true },
                    category: { type: 'string' },
                    streamKey: { type: 'string', description: 'Only returned to the authenticated owner' },
                    isLive: { type: 'boolean' },
                    createdAt: { type: 'string', format: 'date-time' },
                    updatedAt: { type: 'string', format: 'date-time' }
                }
            },
            UpdateStreamSettingsRequest: {
                type: 'object',
                properties: {
                    title: { type: 'string', minLength: 1, maxLength: 255 },
                    description: { type: 'string', maxLength: 2000 },
                    visibility: { type: 'string', enum: ['public', 'unlisted', 'private'] },
                    thumbnailUrl: { type: 'string', description: 'Image URL or data URL (max 5 MB)' },
                    categoryId: { type: 'integer', nullable: true }
                }
            },
            StreamKey: {
                type: 'object',
                properties: {
                    streamKey: { type: 'string', example: 'fov_...' },
                    streamId: { type: 'string', example: 'alice', description: 'Public stream handle (the username)' },
                    isLive: { type: 'boolean' },
                    updatedAt: { type: 'string', format: 'date-time' }
                }
            },
            RegisterStreamRequest: {
                type: 'object',
                required: ['tracks', 'audioTracks'],
                properties: {
                    tracks: { type: 'integer', minimum: 1 },
                    audioTracks: { type: 'integer', minimum: 1 },
                    streamId: { type: 'string', description: 'Required. The active stream key shown on the configuration page. It is resolved to its owner and stored under the internal `u<userId>` HLS directory; the public URL is `/stream/<username>`. Missing, malformed, unknown, or revoked keys are refused with 401.' },
                    videoTrackNames: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: { name: { type: 'string' } }
                        },
                        description: 'OBS video track names'
                    },
                    audioTrackNames: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: { name: { type: 'string' } }
                        },
                        description: 'OBS audio track names'
                    }
                }
            },
            StopStreamRequest: {
                type: 'object',
                required: ['streamId'],
                properties: {
                    streamId: { type: 'string', description: 'The active stream key the stream arrived with. Invalid, unknown, or revoked keys are refused with 401 and the running stream is left untouched.' }
                }
            }
        },
        responses: {
            BadRequest: { description: 'Invalid request', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            Unauthorized: { description: 'Authentication required or invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            NotFound: { description: 'Resource not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            ServerError: { description: 'Internal server error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }
        },
        securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
        }
    }
};

export default swaggerDocument;