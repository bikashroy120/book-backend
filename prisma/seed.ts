import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ApprovalStatus,
  Prisma,
  PrismaClient,
  UserRole,
  UserStatus,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';

const categories = [
  { slug: 'novel', nameBn: 'উপন্যাস', nameEn: 'Novel' },
  { slug: 'self-help', nameBn: 'আত্মউন্নয়ন', nameEn: 'Self-help' },
  { slug: 'religion', nameBn: 'ধর্ম', nameEn: 'Religion' },
  { slug: 'poetry', nameBn: 'কবিতা', nameEn: 'Poetry' },
  { slug: 'history', nameBn: 'ইতিহাস', nameEn: 'History' },
  { slug: 'children', nameBn: 'শিশু-কিশোর', nameEn: 'Children' },
  { slug: 'science', nameBn: 'বিজ্ঞান', nameEn: 'Science' },
  { slug: 'biography', nameBn: 'জীবনী', nameEn: 'Biography' },
  { slug: 'education', nameBn: 'শিক্ষা', nameEn: 'Education' },
];

const settings: Array<{ key: string; value: Prisma.InputJsonValue }> = [
  {
    key: 'delivery_charges',
    value: { insideDhaka: 60, outsideDhaka: 120 },
  },
  { key: 'min_withdraw', value: 500 },
  {
    key: 'publishing_terms',
    value: {
      sections: {
        originality_copyright: '',
        content_guidelines: '',
        formatting_cover_specs: '',
        editorial_verification: '',
        pricing_royalty_payment: '',
      },
    },
  },
];

async function seed(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!connectionString || !email || !password) {
    throw new Error(
      'DATABASE_URL, SEED_ADMIN_EMAIL, and SEED_ADMIN_PASSWORD are required',
    );
  }
  if (
    password.length < 12 &&
    (password !== 'admin123' || process.env.NODE_ENV === 'production')
  ) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
  }

  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({
    adapter: new PrismaPg(pool),
  });

  try {
    const hashedPassword = await bcrypt.hash(password, 12);
    const admin = await prisma.user.upsert({
      where: { email },
      create: {
        name: 'Super Admin',
        email,
        password: hashedPassword,
        role: UserRole.SUPER_ADMIN,
        emailVerifiedAt: new Date(),
      },
      update: {
        password: hashedPassword,
        role: UserRole.SUPER_ADMIN,
        status: UserStatus.ACTIVE,
      },
    });

    const authorUser = await prisma.user.upsert({
      where: { email: 'demo.author@example.test' },
      create: {
        id: 'seed-demo-author',
        name: 'Demo Author',
        email: 'demo.author@example.test',
        password: hashedPassword,
        role: UserRole.AUTHOR,
      },
      update: { role: UserRole.AUTHOR, status: UserStatus.ACTIVE },
    });
    const customer = await prisma.user.upsert({
      where: { email: 'demo.customer@example.test' },
      create: {
        id: 'seed-demo-customer',
        name: 'Demo Customer',
        email: 'demo.customer@example.test',
        password: hashedPassword,
        role: UserRole.USER,
      },
      update: { role: UserRole.USER, status: UserStatus.ACTIVE },
    });
    const employee = await prisma.user.upsert({
      where: { email: 'demo.employee@example.test' },
      create: {
        id: 'seed-demo-employee',
        name: 'Demo Employee',
        email: 'demo.employee@example.test',
        password: hashedPassword,
        role: UserRole.WORKER,
        jobTitle: 'Shop Assistant',
        department: 'Sales',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        shiftStart: '09:00',
        shiftEnd: '17:00',
        monthlySalary: 18000,
      },
      update: {
        role: UserRole.WORKER,
        status: UserStatus.ACTIVE,
        jobTitle: 'Shop Assistant',
        department: 'Sales',
        monthlySalary: 18000,
      },
    });

    for (const category of categories) {
      await prisma.category.upsert({
        where: { slug: category.slug },
        create: category,
        update: {
          nameBn: category.nameBn,
          nameEn: category.nameEn,
        },
      });
    }

    for (const publisher of [
      {
        code: 'HP-PUB-001',
        nameBn: 'হোসন্তা প্রকাশন',
        nameEn: 'Hosonta Prokashon',
      },
      {
        code: 'HP-PUB-002',
        nameBn: 'নমুনা প্রকাশনী',
        nameEn: 'Sample Publications',
      },
    ]) {
      await prisma.publisher.upsert({
        where: { code: publisher.code },
        create: publisher,
        update: {
          nameBn: publisher.nameBn,
          nameEn: publisher.nameEn,
        },
      });
    }

    const publisher = await prisma.publisher.upsert({
      where: { code: 'HP-PUB-001' },
      create: {
        code: 'HP-PUB-001',
        nameBn: 'হোসন্তা প্রকাশন',
        nameEn: 'Hosonta Prokashon',
      },
      update: {},
    });
    const novelCategory = await prisma.category.upsert({
      where: { slug: 'novel' },
      create: { slug: 'novel', nameBn: 'উপন্যাস', nameEn: 'Novel' },
      update: {},
    });
    const authorProfile = await prisma.authorProfile.upsert({
      where: { userId: authorUser.id },
      create: {
        id: 'seed-demo-author-profile',
        userId: authorUser.id,
        bio: 'A sample author profile for local development.',
        status: ApprovalStatus.APPROVED,
        isVerified: true,
        agreedToTermsAt: new Date('2025-01-01T00:00:00.000Z'),
      },
      update: {
        bio: 'A sample author profile for local development.',
        status: ApprovalStatus.APPROVED,
        isVerified: true,
      },
    });
    const book = await prisma.book.upsert({
      where: { slug: 'demo-sample-book' },
      create: {
        id: 'seed-demo-book',
        title: 'Demo Sample Book',
        slug: 'demo-sample-book',
        sku: 'DEMO-BOOK-001',
        description: 'Sample book data created by the development seed.',
        publisherId: publisher.id,
        categoryId: novelCategory.id,
        authorId: authorProfile.id,
        authorName: authorUser.name,
        totalPages: 180,
        publishYear: 2025,
        wholesalePrice: 180,
        price: 300,
        salePrice: 300,
        royaltyRate: 10,
        stock: 18,
        alertLimit: 5,
        availability: 'IN_STOCK',
        status: 'PUBLISHED',
        publishedAt: new Date('2025-01-01T00:00:00.000Z'),
      },
      update: {
        title: 'Demo Sample Book',
        publisherId: publisher.id,
        categoryId: novelCategory.id,
        authorId: authorProfile.id,
        authorName: authorUser.name,
        price: 300,
        salePrice: 300,
        stock: 18,
      },
    });
    const address = await prisma.address.upsert({
      where: { id: 'seed-demo-address' },
      create: {
        id: 'seed-demo-address',
        userId: customer.id,
        fullName: customer.name,
        phone: '+8801700000001',
        division: 'Dhaka',
        district: 'Dhaka',
        upazila: 'Dhanmondi',
        details: 'House 1, Road 1 (sample address)',
        isDefault: true,
      },
      update: { userId: customer.id, fullName: customer.name },
    });
    const shop = await prisma.shop.upsert({
      where: { id: 'seed-demo-shop' },
      create: {
        id: 'seed-demo-shop',
        name: 'Demo Bookshop',
        shopType: 'BOOKSTORE',
        ownerName: 'Demo Shop Owner',
        phone: '+8801700000002',
        district: 'Dhaka',
        area: 'Dhanmondi',
        address: 'Sample shop address',
      },
      update: { name: 'Demo Bookshop', ownerName: 'Demo Shop Owner' },
    });

    await prisma.employeeAttendance.upsert({
      where: {
        employeeId_workDate: {
          employeeId: employee.id,
          workDate: new Date('2025-01-02T00:00:00.000Z'),
        },
      },
      create: {
        id: 'seed-demo-attendance',
        employeeId: employee.id,
        workDate: new Date('2025-01-02T00:00:00.000Z'),
        checkInAt: new Date('2025-01-02T03:00:00.000Z'),
        checkOutAt: new Date('2025-01-02T11:00:00.000Z'),
        checkInNote: 'Sample attendance record',
      },
      update: { checkInNote: 'Sample attendance record' },
    });
    await prisma.employeeActivity.upsert({
      where: { id: 'seed-demo-employee-activity' },
      create: {
        id: 'seed-demo-employee-activity',
        employeeId: employee.id,
        title: 'Demo inventory check',
        description: 'Checked the sample book inventory.',
      },
      update: { employeeId: employee.id },
    });

    const followUp = await prisma.followUp.upsert({
      where: { customerId: customer.id },
      create: {
        id: 'seed-demo-follow-up',
        customerId: customer.id,
        assignedToId: admin.id,
        latestNote: 'Sample follow-up note.',
      },
      update: { assignedToId: admin.id, latestNote: 'Sample follow-up note.' },
    });
    await prisma.followUpLog.upsert({
      where: { id: 'seed-demo-follow-up-log' },
      create: {
        id: 'seed-demo-follow-up-log',
        followUpId: followUp.id,
        actorId: admin.id,
        note: 'Created sample follow-up.',
      },
      update: { followUpId: followUp.id, actorId: admin.id },
    });

    await prisma.bookSubmission.upsert({
      where: { id: 'seed-demo-book-submission' },
      create: {
        id: 'seed-demo-book-submission',
        authorId: authorProfile.id,
        reviewerId: admin.id,
        title: 'Demo Book Submission',
        submittedData: { description: 'Sample submission data.' },
        reviewNote: 'Sample submission for development.',
      },
      update: { authorId: authorProfile.id, reviewerId: admin.id },
    });
    await prisma.verificationToken.upsert({
      where: { token: 'seed-expired-verification-token' },
      create: {
        id: 'seed-demo-verification-token',
        token: 'seed-expired-verification-token',
        type: 'VERIFY_EMAIL',
        userId: customer.id,
        expiresAt: new Date('2020-01-01T00:00:00.000Z'),
      },
      update: { userId: customer.id },
    });
    await prisma.authorApplication.upsert({
      where: { id: 'seed-demo-author-application' },
      create: {
        id: 'seed-demo-author-application',
        applicantId: customer.id,
        reviewerId: admin.id,
        fullName: customer.name,
        email: customer.email,
        writingSince: '2020',
        address: 'Sample address, Dhaka',
        primaryGenre: 'Novel',
        shortBio: 'Sample author application.',
        writingSample: 'A short fictional sample written for development.',
        status: ApprovalStatus.PENDING,
      },
      update: { applicantId: customer.id, reviewerId: admin.id },
    });

    await prisma.bookImage.upsert({
      where: { id: 'seed-demo-book-image' },
      create: {
        id: 'seed-demo-book-image',
        bookId: book.id,
        url: 'https://example.test/images/demo-book.jpg',
      },
      update: { bookId: book.id },
    });
    await prisma.bookEditHistory.upsert({
      where: { id: 'seed-demo-book-edit' },
      create: {
        id: 'seed-demo-book-edit',
        bookId: book.id,
        editorId: admin.id,
        action: 'CREATED',
        changes: { title: { to: 'Demo Sample Book' } },
      },
      update: { bookId: book.id, editorId: admin.id },
    });
    const courier = await prisma.courier.upsert({
      where: { name: 'Default Courier' },
      create: { name: 'Default Courier', isActive: true },
      update: { isActive: true },
    });
    const order = await prisma.order.upsert({
      where: { orderNo: 'DEMO-ORDER-001' },
      create: {
        id: 'seed-demo-order',
        orderNo: 'DEMO-ORDER-001',
        channel: 'WEBSITE',
        customerId: customer.id,
        staffId: admin.id,
        addressId: address.id,
        shipName: customer.name,
        shipPhone: '+8801700000001',
        shipAddress: 'House 1, Road 1 (sample address)',
        shipDistrict: 'Dhaka',
        status: 'PROCESSING',
        deliveryStatus: 'READY_TO_SHIP',
        paymentStatus: 'UNPAID',
        paymentMethod: 'COD',
        courierId: courier.id,
        subtotal: 600,
        deliveryCharge: 60,
        total: 660,
        dueAmount: 660,
      },
      update: {
        customerId: customer.id,
        staffId: admin.id,
        addressId: address.id,
        courierId: courier.id,
        subtotal: 600,
        total: 660,
        dueAmount: 660,
      },
    });
    const fulfillment = await prisma.orderFulfillment.upsert({
      where: {
        orderId_type: { orderId: order.id, type: 'STANDARD' },
      },
      create: {
        id: 'seed-demo-order-fulfillment',
        orderId: order.id,
        type: 'STANDARD',
        status: 'READY_TO_SHIP',
        deliveryCharge: 60,
        stockReserved: true,
      },
      update: { orderId: order.id },
    });
    await prisma.orderItem.upsert({
      where: { id: 'seed-demo-order-item' },
      create: {
        id: 'seed-demo-order-item',
        orderId: order.id,
        fulfillmentId: fulfillment.id,
        bookId: book.id,
        titleSnapshot: book.title,
        unitPrice: 300,
        quantity: 2,
        lineTotal: 600,
      },
      update: {
        orderId: order.id,
        fulfillmentId: fulfillment.id,
        bookId: book.id,
      },
    });
    await prisma.stockMovement.upsert({
      where: { id: 'seed-demo-stock-movement' },
      create: {
        id: 'seed-demo-stock-movement',
        bookId: book.id,
        orderId: order.id,
        createdById: admin.id,
        type: 'SALE',
        quantity: -2,
        balanceAfter: 18,
        note: 'Sample order stock movement.',
      },
      update: { bookId: book.id, orderId: order.id },
    });
    await prisma.wishlist.upsert({
      where: { userId_bookId: { userId: customer.id, bookId: book.id } },
      create: { userId: customer.id, bookId: book.id },
      update: {},
    });
    const review = await prisma.review.upsert({
      where: { bookId_userId: { bookId: book.id, userId: customer.id } },
      create: {
        id: 'seed-demo-review',
        bookId: book.id,
        userId: customer.id,
        rating: 5,
        title: 'A lovely sample',
        comment: 'Sample review data for local development.',
        status: 'APPROVED',
        moderatorId: admin.id,
        moderatedAt: new Date('2025-01-03T00:00:00.000Z'),
      },
      update: { status: 'APPROVED', moderatorId: admin.id },
    });
    await prisma.reviewReport.upsert({
      where: {
        reviewId_reporterId: { reviewId: review.id, reporterId: authorUser.id },
      },
      create: {
        id: 'seed-demo-review-report',
        reviewId: review.id,
        reporterId: authorUser.id,
        reason: 'Sample moderation report.',
      },
      update: { reason: 'Sample moderation report.' },
    });

    await prisma.orderStatusHistory.upsert({
      where: { id: 'seed-demo-order-history' },
      create: {
        id: 'seed-demo-order-history',
        orderId: order.id,
        changedById: admin.id,
        status: 'PROCESSING',
        deliveryStatus: 'READY_TO_SHIP',
        note: 'Sample order status update.',
      },
      update: { orderId: order.id, changedById: admin.id },
    });
    await prisma.payment.upsert({
      where: { id: 'seed-demo-payment' },
      create: {
        id: 'seed-demo-payment',
        orderId: order.id,
        amount: 0,
        method: 'COD',
        receivedById: admin.id,
      },
      update: { orderId: order.id, receivedById: admin.id },
    });
    await prisma.orderIssue.upsert({
      where: { id: 'seed-demo-order-issue' },
      create: {
        id: 'seed-demo-order-issue',
        orderId: order.id,
        userId: customer.id,
        subject: 'Sample delivery question',
        details: 'This is a sample order issue.',
      },
      update: { orderId: order.id, userId: customer.id },
    });

    const manuscript = await prisma.manuscript.upsert({
      where: { code: 'DEMO-MANUSCRIPT-001' },
      create: {
        id: 'seed-demo-manuscript',
        code: 'DEMO-MANUSCRIPT-001',
        title: 'Demo Manuscript',
        genre: 'Novel',
        authorId: authorProfile.id,
        submitType: 'TEXT',
        textContent: 'Sample manuscript text for development.',
        editorId: admin.id,
      },
      update: { authorId: authorProfile.id, editorId: admin.id },
    });
    await prisma.manuscriptFeedback.upsert({
      where: { id: 'seed-demo-manuscript-feedback' },
      create: {
        id: 'seed-demo-manuscript-feedback',
        manuscriptId: manuscript.id,
        authorUserId: authorUser.id,
        message: 'Sample editorial feedback.',
      },
      update: { manuscriptId: manuscript.id, authorUserId: authorUser.id },
    });

    const payout = await prisma.payoutRequest.upsert({
      where: { code: 'DEMO-PAYOUT-001' },
      create: {
        id: 'seed-demo-payout',
        code: 'DEMO-PAYOUT-001',
        authorId: authorProfile.id,
        amount: 60,
        method: 'BKASH',
        accountNo: '01700000003',
        status: 'PENDING',
      },
      update: { authorId: authorProfile.id, amount: 60 },
    });
    await prisma.royaltyEntry.upsert({
      where: { orderItemId: 'seed-demo-order-item' },
      create: {
        id: 'seed-demo-royalty',
        authorId: authorProfile.id,
        bookId: book.id,
        orderItemId: 'seed-demo-order-item',
        copies: 2,
        ratePerCopy: 30,
        rate: 10,
        amount: 60,
        status: 'REQUESTED',
        payoutId: payout.id,
      },
      update: { authorId: authorProfile.id, payoutId: payout.id },
    });
    await prisma.costEntry.upsert({
      where: { id: 'seed-demo-cost' },
      create: {
        id: 'seed-demo-cost',
        category: 'BOOK_PRODUCTION',
        productionType: 'PRINTING',
        bookId: book.id,
        title: 'Demo book printing',
        amount: 2500,
        date: new Date('2025-01-01T00:00:00.000Z'),
        note: 'Sample production cost.',
        createdById: admin.id,
      },
      update: { bookId: book.id, createdById: admin.id },
    });
    await prisma.costEntry.upsert({
      where: { id: 'seed-demo-salary-cost' },
      create: {
        id: 'seed-demo-salary-cost',
        category: 'EMPLOYEE_SALARY',
        employeeId: employee.id,
        title: 'Demo employee salary',
        amount: 18000,
        date: new Date('2025-01-01T00:00:00.000Z'),
        createdById: admin.id,
      },
      update: { employeeId: employee.id, createdById: admin.id },
    });

    await prisma.contactMessage.upsert({
      where: { id: 'seed-demo-contact-message' },
      create: {
        id: 'seed-demo-contact-message',
        name: 'Demo Visitor',
        email: 'demo.visitor@example.test',
        subject: 'Sample contact message',
        message: 'This is a sample contact message.',
        repliedById: admin.id,
        reply: 'This is a sample reply.',
        repliedAt: new Date('2025-01-04T00:00:00.000Z'),
        status: 'REPLIED',
      },
      update: { repliedById: admin.id, status: 'REPLIED' },
    });
    await prisma.magazine.upsert({
      where: { id: 'seed-demo-magazine' },
      create: {
        id: 'seed-demo-magazine',
        title: 'Demo Magazine Article',
        category: 'Literature',
        summary: 'A sample magazine article.',
        content: 'Sample editorial content for local development.',
        authorId: customer.id,
      },
      update: { authorId: customer.id },
    });

    for (const setting of settings) {
      await prisma.setting.upsert({
        where: { key: setting.key },
        create: setting,
        update: { value: setting.value },
      });
    }

    await prisma.setting.upsert({
      where: { key: 'demo_seed_version' },
      create: { key: 'demo_seed_version', value: '1' },
      update: { value: '1' },
    });
    console.log('Database seed completed with sample records for all models.');
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void seed().catch((error: unknown) => {
  const detail = error instanceof Error ? error.message : 'Unknown error';
  console.error(`Database seed failed: ${detail}`);
  process.exitCode = 1;
});
