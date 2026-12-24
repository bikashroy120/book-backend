import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../core/database/prisma.service';
import { MailService } from '../../core/mail/mail.service';
import { RoyaltyService } from '../royalties/royalty.service';
import { AuthorsService } from './authors.service';
import { UpdateAuthorProfileDTO } from './dto/update-author-profile.dto';

function setup() {
  const authorProfile = {
    findFirst: jest.fn(),
    findUnique: jest.fn().mockResolvedValue({ id: 'ap1' }),
    update: jest.fn().mockResolvedValue({ id: 'ap1' }),
  };
  const service = new AuthorsService(
    { authorProfile } as unknown as PrismaService,
    {} as MailService,
    {} as RoyaltyService,
  );
  return { service, authorProfile };
}

describe('UpdateAuthorProfileDTO.avatarUrl', () => {
  const errorsFor = async (avatarUrl: unknown) =>
    (
      await validate(plainToInstance(UpdateAuthorProfileDTO, { avatarUrl }))
    ).map((error) => error.property);

  it('accepts an uploaded image link, a local upload path or null', async () => {
    expect(await errorsFor('https://res.cloudinary.com/x/author.jpg')).toEqual(
      [],
    );
    expect(await errorsFor('/uploads/images/author.webp')).toEqual([]);
    expect(await errorsFor(null)).toEqual([]);
  });

  it('rejects anything that is not an image link', async () => {
    expect(await errorsFor('javascript:alert(1)')).toEqual(['avatarUrl']);
  });
});

describe('AuthorsService author image', () => {
  it('returns the photo as imageUrl on the public author page', async () => {
    const { service, authorProfile } = setup();
    authorProfile.findFirst.mockResolvedValue({
      id: 'ap1',
      bio: 'Bio',
      facebookUrl: null,
      instagramUrl: null,
      websiteUrl: null,
      isVerified: true,
      createdAt: new Date('2026-01-01'),
      user: { name: 'Lekhok', avatarUrl: 'https://cdn.example.com/a.jpg' },
      books: [{ id: 'b1' }, { id: 'b2' }],
    });

    const author = await service.getPublicAuthorById('ap1');

    expect(author).toMatchObject({
      id: 'ap1',
      name: 'Lekhok',
      imageUrl: 'https://cdn.example.com/a.jpg',
      avatarUrl: 'https://cdn.example.com/a.jpg',
      isVerified: true,
      bookCount: 2,
    });
  });

  it('lets an author change their photo', async () => {
    const { service, authorProfile } = setup();

    await service.updateAuthorProfile('u1', {
      avatarUrl: 'https://cdn.example.com/new.jpg',
    });

    expect(authorProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ap1' },
        data: {
          user: { update: { avatarUrl: 'https://cdn.example.com/new.jpg' } },
        },
      }),
    );
  });

  it('lets an admin set the photo of any author by profile id', async () => {
    const { service, authorProfile } = setup();

    await service.updateAuthorProfileById('ap1', {
      avatarUrl: 'https://cdn.example.com/admin.jpg',
      bio: 'Notun bio',
    });

    expect(authorProfile.findUnique).toHaveBeenCalledWith({
      where: { id: 'ap1' },
      select: { id: true },
    });
    expect(authorProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          bio: 'Notun bio',
          user: { update: { avatarUrl: 'https://cdn.example.com/admin.jpg' } },
        },
      }),
    );
  });
});
