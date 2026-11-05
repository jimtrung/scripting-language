import { NestFactory } from '@nestjs/core';
import multer from 'multer';
import { AppModule, ObserveInstrument } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  app.enableCors({
    origin: true,
    credentials: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type,Accept,Authorization',
  });

  // Handle multipart/form-data requests globally (e.g. mock generator uploads)
  const upload = multer({ storage: multer.memoryStorage() }).any();
  app.use((req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
      upload(req, res, (err) => {
        if (err) return next(err);
        next();
      });
    } else {
      next();
    }
  });

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  console.log(`Backend server is running on port ${port}`);
}
bootstrap();
