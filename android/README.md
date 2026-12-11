# Android nativo

Proyecto Kotlin y Jetpack Compose para `edxear.lectorvencimientos`, previsto para Google Play.
Esta versión inicial solo muestra una pantalla informativa: **no reemplaza todavía la PWA**.
No incluye inicio de sesión, inventario, sincronización, cámara, OCR ni notificaciones.
No debe publicarse ni utilizarse para gestionar productos.

## Compilación local

Se necesitan JDK 17 y Android SDK con plataforma 36. Abrí esta carpeta en Android Studio
y permití que instale los componentes requeridos, o configurá `JAVA_HOME` y `ANDROID_HOME`.

En Windows, desde esta carpeta:

```powershell
.\gradlew.bat :app:assembleDebug
```

El proyecto apunta a Android 16 (API 36). La publicación en Google Play requiere además
completar y probar las funciones de la PWA, autenticación, sincronización segura,
notificaciones, permisos, políticas de privacidad, firma y pruebas en dispositivos reales.
El identificador de aplicación no debe cambiarse después de publicar.
