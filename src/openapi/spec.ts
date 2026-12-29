export function buildOpenApiSpec(apiPublicUrl: string) {
  const jsonContent = (schema: Record<string, unknown>) => ({
    'application/json': { schema },
  });

  const errRef = {
    description: 'Error response',
    content: jsonContent({ $ref: '#/components/schemas/ErrorResponse' }),
  };

  const ok = (description: string) => ({
    description,
    content: jsonContent({ $ref: '#/components/schemas/SuccessResponse' }),
  });

  const pageOk = (description: string) => ({
    description,
    content: jsonContent({ $ref: '#/components/schemas/PaginatedResponse' }),
  });

  const bearerAuth = [{ bearerAuth: [] }];

  const uuidParam = (name = 'id') => ({
    name,
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });

  const paginationParams = [
    { name: 'page', in: 'query', schema: { type: 'integer', default: 1, minimum: 1 } },
    { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
  ];

  return {
    openapi: '3.1.0',
    info: {
      title: 'Super-Revibe LMS API',
      version: '1.0.0',
      description:
        'Production REST API for Super-Revibe online learning platform (initially focused on DIU and Bangladesh university students). Monetary values are persisted in integer paisa (100 paisa = 1 BDT); responses include both `*Minor` and formatted `*Bdt` fields.',
    },
    servers: [{ url: `${apiPublicUrl.replace(/\/$/, '')}/api/v1`, description: 'Primary API v1' }],
    tags: [
      { name: 'Health' },
      { name: 'Auth' },
      { name: 'Users' },
      { name: 'Academic' },
      { name: 'Categories' },
      { name: 'Courses' },
      { name: 'Sections & Lessons' },
      { name: 'Enrollments' },
      { name: 'Coupons' },
      { name: 'Orders' },
      { name: 'Payments' },
      { name: 'Assignments' },
      { name: 'Quizzes' },
      { name: 'Progress' },
      { name: 'Reviews' },
      { name: 'Wishlist' },
      { name: 'Notifications' },
      { name: 'Uploads' },
      { name: 'Admin' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: '15-minute access token returned by /auth/register, /auth/login, or /auth/refresh',
        },
        refreshCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'sr_refresh',
          description: 'HttpOnly rotating refresh token cookie scoped to /api/v1/auth',
        },
      },
      schemas: {
        SuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', const: true },
            message: { type: 'string' },
            data: {},
          },
          required: ['success', 'message', 'data'],
        },
        PaginatedResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', const: true },
            data: { type: 'array', items: {} },
            pagination: {
              type: 'object',
              properties: {
                page: { type: 'integer' },
                limit: { type: 'integer' },
                total: { type: 'integer' },
                totalPages: { type: 'integer' },
              },
            },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', const: false },
            message: { type: 'string' },
            error: {
              type: 'object',
              properties: { code: { type: 'string' } },
              required: ['code'],
            },
          },
        },
      },
    },
    paths: {
      '/health': {
        get: { tags: ['Health'], summary: 'Liveness check', responses: { 200: ok('Service running') } },
      },
      '/health/ready': {
        get: {
          tags: ['Health'],
          summary: 'Readiness check (verifies PostgreSQL)',
          responses: { 200: ok('Ready'), 503: errRef },
        },
      },
      // Auth
      '/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Register a student account',
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['name', 'email', 'password'],
              properties: {
                name: { type: 'string', example: 'Rahim Ahmed' },
                email: { type: 'string', format: 'email', example: 'rahim@diu.edu.bd' },
                password: { type: 'string', minLength: 8, example: 'StrongPass123!' },
                phone: { type: 'string', example: '01700000000' },
              },
            }),
          },
          responses: { 201: ok('Registered'), 409: errRef },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Authenticate and receive access token + HttpOnly refresh cookie',
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['email', 'password'],
              properties: {
                email: { type: 'string', format: 'email' },
                password: { type: 'string' },
              },
            }),
          },
          responses: { 200: ok('Authenticated'), 401: errRef },
        },
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate refresh cookie and issue a new access token',
          security: [{ refreshCookie: [] }],
          responses: { 200: ok('Token refreshed'), 401: errRef },
        },
      },
      '/auth/logout': {
        post: { tags: ['Auth'], summary: 'Revoke current session family and clear cookie', responses: { 200: ok('Logged out') } },
      },
      '/auth/logout-all': {
        post: { tags: ['Auth'], summary: 'Revoke all active sessions for current user', security: bearerAuth, responses: { 200: ok('All sessions revoked'), 401: errRef } },
      },
      '/auth/me': {
        get: { tags: ['Auth'], summary: 'Get authenticated user profile', security: bearerAuth, responses: { 200: ok('Profile retrieved'), 401: errRef } },
      },
      '/auth/change-password': {
        post: {
          tags: ['Auth'],
          summary: 'Change password and revoke all active sessions',
          security: bearerAuth,
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['currentPassword', 'newPassword'],
              properties: {
                currentPassword: { type: 'string' },
                newPassword: { type: 'string', minLength: 8 },
              },
            }),
          },
          responses: { 200: ok('Password changed'), 400: errRef },
        },
      },
      // Users
      '/users/me': {
        get: { tags: ['Users'], summary: 'Get own profile', security: bearerAuth, responses: { 200: ok('Profile') } },
        patch: {
          tags: ['Users'],
          summary: 'Update own profile (name, phone, avatar key)',
          security: bearerAuth,
          requestBody: {
            content: jsonContent({
              type: 'object',
              properties: {
                name: { type: 'string' },
                phone: { type: 'string', nullable: true },
                profileImageKey: { type: 'string', nullable: true },
              },
            }),
          },
          responses: { 200: ok('Updated') },
        },
      },
      '/users/{id}': {
        get: { tags: ['Users'], summary: 'Get user (full for self/admin, public fields for instructors)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('User'), 403: errRef } },
      },
      '/users/{id}/instructor-profile': {
        patch: { tags: ['Users'], summary: 'Update instructor bio/designation', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated'), 403: errRef } },
      },
      // Academic
      '/institutions': {
        get: { tags: ['Academic'], summary: 'List institutions', responses: { 200: ok('Institutions') } },
        post: { tags: ['Academic'], summary: 'Create institution (Admin)', security: bearerAuth, responses: { 201: ok('Created'), 403: errRef } },
      },
      '/departments': {
        get: { tags: ['Academic'], summary: 'List departments', parameters: [{ name: 'institutionId', in: 'query', schema: { type: 'string', format: 'uuid' } }], responses: { 200: ok('Departments') } },
        post: { tags: ['Academic'], summary: 'Create department (Admin)', security: bearerAuth, responses: { 201: ok('Created'), 403: errRef } },
      },
      '/semesters': {
        get: { tags: ['Academic'], summary: 'List semesters', parameters: [{ name: 'institutionId', in: 'query', schema: { type: 'string', format: 'uuid' } }], responses: { 200: ok('Semesters') } },
        post: { tags: ['Academic'], summary: 'Create semester (Admin)', security: bearerAuth, responses: { 201: ok('Created'), 403: errRef } },
      },
      // Categories
      '/categories': {
        get: { tags: ['Categories'], summary: 'List categories with published course counts', responses: { 200: ok('Categories') } },
        post: { tags: ['Categories'], summary: 'Create category (Admin)', security: bearerAuth, responses: { 201: ok('Created') } },
      },
      '/categories/{id}': {
        patch: { tags: ['Categories'], summary: 'Update category (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
        delete: { tags: ['Categories'], summary: 'Delete category (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted') } },
      },
      // Courses
      '/courses': {
        get: {
          tags: ['Courses'],
          summary: 'Search, filter, sort, and paginate courses',
          parameters: [
            ...paginationParams,
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['ACADEMIC', 'SKILL'] } },
            { name: 'categoryId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'institutionId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'departmentId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'semesterId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'isFree', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'price_asc', 'price_desc', 'title_asc'] } },
          ],
          responses: { 200: pageOk('Courses list') },
        },
        post: {
          tags: ['Courses'],
          summary: 'Create course in DRAFT status (Instructor/Admin)',
          security: bearerAuth,
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['title', 'type'],
              properties: {
                title: { type: 'string' },
                slug: { type: 'string' },
                type: { type: 'string', enum: ['ACADEMIC', 'SKILL'] },
                description: { type: 'string' },
                priceBdt: { type: 'number', example: 1500 },
                priceMinor: { type: 'integer', example: 150000 },
                categoryId: { type: 'string', format: 'uuid' },
                institutionId: { type: 'string', format: 'uuid' },
                departmentId: { type: 'string', format: 'uuid' },
                semesterId: { type: 'string', format: 'uuid' },
              },
            }),
          },
          responses: { 201: ok('Created'), 403: errRef },
        },
      },
      '/courses/mine': {
        get: {
          tags: ['Courses'],
          summary: 'List own courses including drafts/archived (Instructor/Admin dashboard)',
          security: bearerAuth,
          parameters: [
            ...paginationParams,
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['ACADEMIC', 'SKILL'] } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
          ],
          responses: { 200: pageOk('Courses list'), 403: errRef },
        },
      },
      '/courses/{slug}': {
        get: { tags: ['Courses'], summary: 'Get course detail by slug (paid lessons protected)', parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: ok('Course detail'), 404: errRef } },
      },
      '/courses/{id}': {
        patch: { tags: ['Courses'], summary: 'Update course (Owner Instructor/Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated'), 403: errRef } },
        delete: { tags: ['Courses'], summary: 'Delete course (Owner Instructor/Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted'), 409: errRef } },
      },
      '/courses/{id}/publish': {
        post: { tags: ['Courses'], summary: 'Publish course', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Published') } },
      },
      '/courses/{id}/unpublish': {
        post: { tags: ['Courses'], summary: 'Unpublish course back to DRAFT', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Unpublished') } },
      },
      '/courses/{id}/archive': {
        post: { tags: ['Courses'], summary: 'Archive course', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Archived') } },
      },
      '/courses/{id}/instructors': {
        post: { tags: ['Courses'], summary: 'Assign instructor to course (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 201: ok('Assigned') } },
      },
      // Sections & Lessons
      '/courses/{courseId}/sections': {
        post: { tags: ['Sections & Lessons'], summary: 'Create course section', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Created') } },
      },
      '/sections/{id}': {
        patch: { tags: ['Sections & Lessons'], summary: 'Update section', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
        delete: { tags: ['Sections & Lessons'], summary: 'Delete section', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted') } },
      },
      '/sections/{sectionId}/lessons': {
        post: { tags: ['Sections & Lessons'], summary: 'Create lesson (accepts YouTube URL or 11-char ID)', security: bearerAuth, parameters: [uuidParam('sectionId')], responses: { 201: ok('Created') } },
      },
      '/lessons/{id}': {
        get: { tags: ['Sections & Lessons'], summary: 'Get lesson (preview or enrolled/manager only)', parameters: [uuidParam()], responses: { 200: ok('Lesson'), 403: errRef } },
        patch: { tags: ['Sections & Lessons'], summary: 'Update lesson', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
        delete: { tags: ['Sections & Lessons'], summary: 'Delete lesson', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted') } },
      },
      '/lessons/{lessonId}/resources': {
        post: { tags: ['Sections & Lessons'], summary: 'Add learning resource to lesson', security: bearerAuth, parameters: [uuidParam('lessonId')], responses: { 201: ok('Added') } },
      },
      // Enrollments
      '/courses/{courseId}/enroll': {
        post: { tags: ['Enrollments'], summary: 'Enroll directly in a free published course', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Enrolled'), 402: errRef, 409: errRef } },
      },
      '/courses/{courseId}/enrollments': {
        get: { tags: ['Enrollments'], summary: 'List enrolled students for a course (Owner Instructor/Admin)', security: bearerAuth, parameters: [uuidParam('courseId'), ...paginationParams], responses: { 200: pageOk('Enrollments'), 403: errRef } },
      },
      '/enrollments/me': {
        get: { tags: ['Enrollments'], summary: 'List own enrollments', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Enrollments') } },
      },
      '/enrollments/{id}': {
        get: { tags: ['Enrollments'], summary: 'Get enrollment detail', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Enrollment'), 403: errRef } },
      },
      // Coupons
      '/coupons': {
        post: { tags: ['Coupons'], summary: 'Create coupon (Admin)', security: bearerAuth, responses: { 201: ok('Created') } },
        get: { tags: ['Coupons'], summary: 'List coupons (Admin)', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Coupons') } },
      },
      '/coupons/validate': {
        post: {
          tags: ['Coupons'],
          summary: 'Validate coupon and calculate server-side discount',
          security: bearerAuth,
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['code', 'courseIds'],
              properties: {
                code: { type: 'string', example: 'WELCOME10' },
                courseIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
              },
            }),
          },
          responses: { 200: ok('Coupon valid'), 400: errRef, 409: errRef },
        },
      },
      '/coupons/{id}': {
        get: { tags: ['Coupons'], summary: 'Get coupon (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Coupon') } },
        patch: { tags: ['Coupons'], summary: 'Update coupon (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
        delete: { tags: ['Coupons'], summary: 'Delete coupon (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted') } },
      },
      // Orders
      '/orders': {
        post: {
          tags: ['Orders'],
          summary: 'Create order (reserves coupon atomically; fulfills immediately if total is 0)',
          security: bearerAuth,
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['courseIds'],
              properties: {
                courseIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
                couponCode: { type: 'string' },
              },
            }),
          },
          responses: { 201: ok('Order created'), 409: errRef },
        },
      },
      '/orders/me': {
        get: { tags: ['Orders'], summary: 'List own orders', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Orders') } },
      },
      '/orders/{id}': {
        get: { tags: ['Orders'], summary: 'Get order detail', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Order') } },
      },
      '/orders/{id}/cancel': {
        post: { tags: ['Orders'], summary: 'Cancel pending order and release coupon reservation', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Cancelled') } },
      },
      // Payments
      '/payments': {
        post: {
          tags: ['Payments'],
          summary: 'Submit manual payment verification proof',
          security: bearerAuth,
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              required: ['orderId', 'method', 'transactionId'],
              properties: {
                orderId: { type: 'string', format: 'uuid' },
                method: { type: 'string', enum: ['BKASH', 'NAGAD', 'ROCKET', 'BANK_TRANSFER', 'OTHER'] },
                transactionId: { type: 'string', example: 'BKS12345XYZ' },
                senderPhone: { type: 'string', example: '01700000000' },
                amountBdt: { type: 'number', example: 1350 },
                amountMinor: { type: 'integer', example: 135000 },
                screenshotKey: { type: 'string' },
              },
            }),
          },
          responses: { 201: ok('Payment submitted'), 400: errRef, 409: errRef },
        },
      },
      '/payments/{id}': {
        get: { tags: ['Payments'], summary: 'Get payment detail with temporary screenshot URL', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Payment') } },
      },
      '/payments/{id}/approve': {
        post: { tags: ['Payments'], summary: 'Approve payment, mark order PAID, redeem coupon, and enroll (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Approved'), 409: errRef } },
      },
      '/payments/{id}/reject': {
        post: { tags: ['Payments'], summary: 'Reject payment, leaving order open for resubmission (Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Rejected'), 409: errRef } },
      },
      // Assignments
      '/courses/{courseId}/assignments': {
        post: { tags: ['Assignments'], summary: 'Create assignment', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Created') } },
        get: { tags: ['Assignments'], summary: 'List assignments for course', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 200: ok('Assignments') } },
      },
      '/assignments/me/submissions': {
        get: { tags: ['Assignments'], summary: 'List current student submissions across all courses', security: bearerAuth, responses: { 200: ok('Submissions') } },
      },
      '/assignments/{id}': {
        get: { tags: ['Assignments'], summary: 'Get assignment detail', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Assignment') } },
        patch: { tags: ['Assignments'], summary: 'Update assignment', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
      },
      '/assignments/{id}/submit': {
        post: { tags: ['Assignments'], summary: 'Submit assignment (multipart files or textResponse)', security: bearerAuth, parameters: [uuidParam()], responses: { 201: ok('Submitted'), 400: errRef, 409: errRef } },
      },
      '/assignments/{id}/submissions': {
        get: { tags: ['Assignments'], summary: 'List submissions (all for manager, own for student)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Submissions') } },
      },
      '/submissions/{id}/grade': {
        patch: { tags: ['Assignments'], summary: 'Grade student submission', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Graded') } },
      },
      // Quizzes
      '/courses/{courseId}/quizzes': {
        post: { tags: ['Quizzes'], summary: 'Create quiz with optional inline questions', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Created') } },
        get: { tags: ['Quizzes'], summary: 'List quizzes for course', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 200: ok('Quizzes') } },
      },
      '/quizzes/{id}': {
        get: { tags: ['Quizzes'], summary: 'Get quiz (answer keys hidden from students)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Quiz') } },
      },
      '/quizzes/{id}/questions': {
        post: { tags: ['Quizzes'], summary: 'Add question to quiz', security: bearerAuth, parameters: [uuidParam()], responses: { 201: ok('Added') } },
      },
      '/quizzes/{id}/attempts': {
        post: { tags: ['Quizzes'], summary: 'Start quiz attempt (answer keys hidden)', security: bearerAuth, parameters: [uuidParam()], responses: { 201: ok('Attempt started'), 409: errRef } },
      },
      '/quizzes/{id}/attempts/me': {
        get: { tags: ['Quizzes'], summary: 'List current student attempts and scores for a quiz', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Attempts') } },
      },
      '/quiz-attempts/{id}/submit': {
        post: { tags: ['Quizzes'], summary: 'Submit quiz attempt for automatic grading', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Graded'), 409: errRef } },
      },
      '/quiz-attempts/{id}/result': {
        get: { tags: ['Quizzes'], summary: 'Get graded quiz result with answer review', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Result'), 409: errRef } },
      },
      // Progress
      '/lessons/{lessonId}/complete': {
        post: { tags: ['Progress'], summary: 'Mark lesson completed/incomplete and save video position', security: bearerAuth, parameters: [uuidParam('lessonId')], responses: { 200: ok('Updated') } },
      },
      '/courses/{courseId}/progress': {
        get: { tags: ['Progress'], summary: 'Get course completion percentage (based on required lessons)', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 200: ok('Progress') } },
      },
      // Reviews
      '/courses/{courseId}/reviews': {
        post: { tags: ['Reviews'], summary: 'Create course review (enrolled students only)', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Created'), 403: errRef, 409: errRef } },
        get: { tags: ['Reviews'], summary: 'List published course reviews', parameters: [uuidParam('courseId'), ...paginationParams], responses: { 200: pageOk('Reviews') } },
      },
      '/reviews/{id}': {
        patch: { tags: ['Reviews'], summary: 'Update own review', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
        delete: { tags: ['Reviews'], summary: 'Delete own review (or Admin)', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Deleted') } },
      },
      // Wishlist
      '/wishlist': {
        get: { tags: ['Wishlist'], summary: 'Get own wishlist', security: bearerAuth, responses: { 200: ok('Wishlist') } },
      },
      '/wishlist/{courseId}': {
        post: { tags: ['Wishlist'], summary: 'Add course to wishlist', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 201: ok('Added') } },
        delete: { tags: ['Wishlist'], summary: 'Remove course from wishlist', security: bearerAuth, parameters: [uuidParam('courseId')], responses: { 200: ok('Removed') } },
      },
      // Notifications
      '/notifications': {
        get: {
          tags: ['Notifications'],
          summary: 'List current user notifications with unreadCount',
          security: bearerAuth,
          parameters: [
            ...paginationParams,
            { name: 'unreadOnly', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          ],
          responses: { 200: pageOk('Notifications') },
        },
      },
      '/notifications/{id}/read': {
        patch: { tags: ['Notifications'], summary: 'Mark a notification as read', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Marked read'), 403: errRef } },
      },
      '/notifications/read-all': {
        post: { tags: ['Notifications'], summary: 'Mark all notifications as read', security: bearerAuth, responses: { 200: ok('All marked read') } },
      },
      // Uploads
      '/uploads': {
        post: { tags: ['Uploads'], summary: 'Upload file directly (multipart field: file)', security: bearerAuth, responses: { 201: ok('Uploaded') } },
      },
      '/uploads/presign': {
        post: { tags: ['Uploads'], summary: 'Request S3 presigned PUT upload URL', security: bearerAuth, responses: { 200: ok('Presigned URL') } },
      },
      // Admin
      '/admin/dashboard': {
        get: { tags: ['Admin'], summary: 'Platform KPIs and revenue summary', security: bearerAuth, responses: { 200: ok('Dashboard') } },
      },
      '/admin/users': {
        get: { tags: ['Admin'], summary: 'List users', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Users') } },
      },
      '/admin/users/{id}/status': {
        patch: { tags: ['Admin'], summary: 'Activate or deactivate user account', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
      },
      '/admin/users/{id}/roles': {
        patch: { tags: ['Admin'], summary: 'Assign user roles', security: bearerAuth, parameters: [uuidParam()], responses: { 200: ok('Updated') } },
      },
      '/admin/courses': {
        get: { tags: ['Admin'], summary: 'List all courses (including drafts/archived)', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Courses') } },
      },
      '/admin/orders': {
        get: { tags: ['Admin'], summary: 'List all orders', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Orders') } },
      },
      '/admin/payments': {
        get: { tags: ['Admin'], summary: 'List all manual payment submissions', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Payments') } },
      },
      '/admin/reports': {
        get: { tags: ['Admin'], summary: 'Revenue by method, orders by status, top coupons & courses', security: bearerAuth, responses: { 200: ok('Reports') } },
      },
      '/admin/audit-logs': {
        get: { tags: ['Admin'], summary: 'Paginated security and admin audit logs', security: bearerAuth, parameters: paginationParams, responses: { 200: pageOk('Audit logs') } },
      },
    },
  };
}
