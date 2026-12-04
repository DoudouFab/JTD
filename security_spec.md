# Spécification de sécurité Firestore — Journal des travaux INASEP

## 1. Invariants de sécurité & contrôle d'accès (RBAC)
1. **Administrateur unique vérifié (`pirquinfabien@gmail.com`)** : L'administrateur doit disposer d'une adresse e-mail vérifiée (`request.auth.token.email_verified == true`). Il gère `preauthorized_emails`, `access_users` et les profils `users` (sans pouvoir supprimer son propre document admin).
2. **Utilisateurs vérifiés et approuvés (`role: 'user'`)** : Toute opération nécessite un compte authentifié avec e-mail vérifié (`request.auth.token.email_verified == true`). La création et la gestion de chantiers propres exigent un statut `approved` dans `/access_users/{uid}` (ou d'être l'administrateur).
3. **Isolation des données personnelles (PII)** : Les adresses e-mail personnelles des profils utilisateurs sont isolées dans `/users/{userId}/private/info`, accessibles uniquement au propriétaire du compte ou à l'administrateur.
4. **Chantiers strictement privés (`visibility: 'private'`) & partage ciblé par dossier** :
   - Un chantier appartient à `ownerId` (et n'est lisible/modifiable que par son propriétaire, ses délégués listés dans `delegateEmails`, ses lecteurs listés dans `readerEmails` ou titulaires d'un `chantierShares/{chantierId}_{uid}` actif et non révoqué).
   - `readerEmails` et `delegateEmails` sont strictement bornés à 3 adresses maximum ; `readerIds` est borné à 25 UIDs.
   - Les invitations (`shareInvites`), codes dossier à 6 chiffres (`dossier_access`) et autorisations (`chantierShares`) sont liés à un seul `chantierId` avec expiration serveur (`expiresAt > request.time`).
5. **Intégrité des journaux (`/chantiers/{chantierId}/journaux/{journalId}`)** :
   - Le parent `/chantiers/{chantierId}` doit exister (`exists()`) et ses permissions sont vérifiées via `get()` (Master Gate).
   - À la création (`create`), le journal est sans signature (`signatureControleur == null`, `signatureLecteur == null`), `authorId == request.auth.uid`, et `chantierOwnerId` correspond au propriétaire du chantier parent.
   - Les pages signées (`signatureControleur` ou `signatureLecteur`) sont verrouillées contre les modifications de contenu ; seules les transitions de signature ou de métadonnées de partage autorisées sont permises.
6. **Horodatage serveur strict** : `createdAt` (à la création) et `updatedAt` (création/mise à jour) doivent valoir `request.time`.

## 2. Payloads de test (« Dirty Dozen ») devant être rejetés (`PERMISSION_DENIED`)
1. **Lecture anonyme** : `get(/chantiers/ch1)` avec `request.auth == null`.
2. **Usurpation d'e-mail non vérifié** : `create(/chantiers/ch1)` avec `email == 'pirquinfabien@gmail.com'` et `email_verified == false`.
3. **Auto-élévation de privilège (User -> Admin)** : `create(/users/u2)` avec `role: 'admin'` par un utilisateur non-admin.
4. **Modification de rôle par un utilisateur** : `update(/users/u2)` changeant `role` de `'user'` à `'admin'`.
5. **Champ fantôme (« Shadow Update »)** : `update(/chantiers/ch1)` ajoutant un champ non autorisé `isApproved: true`.
6. **Usurpation d'identité (`ownerId`)** : `create(/chantiers/ch2)` avec `ownerId: 'autre_uid'`.
7. **Journal orphelin** : `create(/chantiers/inexistant/journaux/j1)` sur un chantier parent inexistant.
8. **Injection d'ID invalide** : `create(/chantiers/bad$id!with*chars)` échouant sur `isValidId()`.
9. **Dépassement de taille (« Denial of Wallet »)** : `create(/chantiers/ch1)` avec `projet` de 5 000 caractères (`> 250`).
10. **Horodatage falsifié** : `create(/chantiers/ch1/journaux/j1)` avec un timestamp client différent de `request.time`.
11. **Fuite PII inter-utilisateurs** : `get(/users/u2/private/info)` effectué par `u3` (non propriétaire, non admin).
12. **Requête `list` sans filtre autorisé** : `list(/chantiers)` ou `list(/chantiers/ch1/journaux)` sans clause correspondant à `ownerId`, `readerIds`, `readerEmails` ou `delegateEmails` de l'utilisateur connecté.
