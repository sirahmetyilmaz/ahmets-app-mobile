type AuthAction = 'login' | 'register' | 'forgotPassword';

const getErrorCode = (error: unknown) => {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code || '');
  }
  return '';
};

export const getFirebaseAuthErrorMessage = (action: AuthAction, error: unknown) => {
  const code = getErrorCode(error);

  if (code === 'auth/network-request-failed') {
    return 'İnternet bağlantısı hatası. Bağlantını kontrol edip tekrar dene.';
  }

  if (code === 'auth/too-many-requests') {
    return 'Çok fazla deneme yapıldı. Bir süre sonra tekrar dene.';
  }

  if (code === 'auth/invalid-email') {
    return 'E-posta formatı geçersiz görünüyor.';
  }

  if (action === 'login') {
    if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
      return 'E-posta veya şifre hatalı.';
    }

    if (code === 'auth/user-disabled') {
      return 'Bu hesap devre dışı bırakılmış.';
    }

    return 'Giriş yapılamadı. Bilgilerini kontrol edip tekrar dene.';
  }

  if (action === 'forgotPassword') {
    if (code === 'auth/user-not-found') {
      return 'Bu e-posta ile kayıtlı bir hesap bulunamadı.';
    }
    if (code === 'auth/user-disabled') {
      return 'Bu hesap devre dışı bırakılmış.';
    }
    return 'Şifre sıfırlama bağlantısı gönderilemedi. Tekrar dene.';
  }

  if (code === 'auth/email-already-in-use') {
    return 'Bu e-postayla zaten bir hesap var. Giriş yapmayı ya da "Şifremi Unuttum"u dene.';
  }

  if (code === 'auth/weak-password') {
    return 'Şifre yeterince güçlü değil.';
  }

  if (code === 'auth/operation-not-allowed') {
    return 'Kayıt işlemi şu anda kullanılamıyor.';
  }

  return 'Kayıt oluşturulamadı. Bilgilerini kontrol edip tekrar dene.';
};
