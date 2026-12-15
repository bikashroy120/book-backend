import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CloudinaryUploadService } from './cloudinary-upload.service';
import { FILE_STORAGE, storageDriver } from './file-storage';
import { LocalDiskStorageService } from './local-disk-storage.service';
import { UploadController } from './upload.controller';
import { UploadUrlPolicy } from './upload-url-policy.service';

@Module({
  imports: [ConfigModule],
  controllers: [UploadController],
  providers: [
    LocalDiskStorageService,
    CloudinaryUploadService,
    UploadUrlPolicy,
    {
      // STORAGE_DRIVER=cloudinary (default) | local
      provide: FILE_STORAGE,
      inject: [ConfigService, LocalDiskStorageService, CloudinaryUploadService],
      useFactory: (
        config: ConfigService,
        local: LocalDiskStorageService,
        cloudinary: CloudinaryUploadService,
      ) => (storageDriver(config) === 'local' ? local : cloudinary),
    },
  ],
  exports: [FILE_STORAGE, CloudinaryUploadService, UploadUrlPolicy],
})
export class UploadModule {}
