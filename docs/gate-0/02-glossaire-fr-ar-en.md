# Glossaire métier français, arabe, anglais (livrable 3)

Il complète le chapitre 41 du document maître pour les mots **visibles à l'écran** du premier lot. Le code est stable et n'est jamais affiché. Les termes arabes et anglais sont des **propositions à relire** par une personne du métier (O-35). Aucun n'est validé à ce jour.

**Règles.** Un mot par notion, le même partout. Le pack sectoriel peut remplacer « véhicule » par « engin » ou « équipement », jamais changer le sens.

## 1. Structure et personnes

| Code | Français | العربية | English |
|---|---|---|---|
| `TENANT` | Organisation cliente | المؤسسة | Organization |
| `LEGAL_ENTITY` | Entité juridique | الكيان القانوني | Legal entity |
| `SITE` | Site, dépôt | الموقع / المستودع | Site, depot |
| `TEAM` | Équipe | الفريق | Team |
| `FLEET_MANAGER` | Responsable de parc | مسؤول الحظيرة | Fleet manager |
| `WORKSHOP_MANAGER` | Chef d'atelier | رئيس الورشة | Workshop manager |
| `TECHNICIAN` | Technicien | تقني | Technician |
| `DRIVER_OPERATOR` | Conducteur, opérateur | سائق / مشغّل | Driver, operator |
| `EXECUTIVE` | Direction | الإدارة العامة | Management |
| `CONTROLLER` | Contrôleur de gestion | مراقب التسيير | Management controller |
| `AUDITOR` | Auditeur | مدقق | Auditor |
| `TENANT_ADMIN` | Administrateur | مسؤول النظام | Administrator |

## 2. Parc

| Code | Français | العربية | English |
|---|---|---|---|
| `FLEET` | Parc | الحظيرة | Fleet |
| `ASSET` | Actif | أصل | Asset |
| `VEHICLE` | Véhicule | مركبة | Vehicle |
| `MACHINE` | Engin | آلية | Machine |
| `ASSET_CLASS` | Classe d'actif | صنف الأصل | Asset class |
| `REGISTRATION` | Immatriculation | رقم التسجيل | Registration number |
| `VIN` | Numéro de châssis | رقم الهيكل | Chassis number (VIN) |
| `METER_READING` | Relevé de compteur | قراءة العداد | Meter reading |
| `ODOMETER` | Compteur kilométrique | عداد المسافة | Odometer |
| `HOUR_METER` | Compteur horaire | عداد الساعات | Hour meter |
| `ASSIGNMENT` | Affectation | التخصيص | Assignment |
| `TRANSFER` | Transfert | التحويل | Transfer |
| `DOCUMENT_EXPIRED` | Document expiré | وثيقة منتهية الصلاحية | Expired document |
| `DOCUMENT_MISSING` | Document absent | وثيقة غير متوفرة | Missing document |
| `DUPLICATE_CANDIDATE` | Doublon possible | تكرار محتمل | Possible duplicate |

## 3. Cycle de vie et disponibilité

| Code | Français | العربية | English |
|---|---|---|---|
| `DRAFT` | Brouillon | مسودة | Draft |
| `ACTIVE` | En service | في الخدمة | In service |
| `IN_TRANSFER` | En transfert | قيد التحويل | In transfer |
| `DISPOSED` | Sorti du parc | مشطوب من الحظيرة | Disposed |
| `AVAILABLE` | Disponible | متاح | Available |
| `UNAVAILABLE_PLANNED` | Arrêt planifié | توقف مبرمج | Planned downtime |
| `UNAVAILABLE_UNPLANNED` | Arrêt non planifié | توقف غير مبرمج | Unplanned downtime |
| `UNKNOWN` | Inconnu | غير معروف | Unknown |
| `DOWNTIME` | Immobilisation | التوقف عن الخدمة | Downtime |

## 4. Préventif, anomalies et ordres de travail

| Code | Français | العربية | English |
|---|---|---|---|
| `PREVENTIVE` | Préventif | الصيانة الوقائية | Preventive maintenance |
| `CORRECTIVE` | Correctif | الصيانة التصحيحية | Corrective maintenance |
| `SERVICE_PLAN` | Plan d'entretien | مخطط الصيانة | Service plan |
| `DUE` | Échéance (date, km ou heures) | حد الاستحقاق | Due point |
| `NOTICE` | Préavis | مهلة التنبيه المسبق | Advance notice |
| `TOLERANCE` | Tolérance | هامش التسامح | Tolerance |
| `DUE_SOON` | Bientôt dû | مستحق قريبًا | Due soon |
| `OVERDUE` | En retard | متأخر | Overdue |
| `INSPECTION` | Inspection | معاينة | Inspection |
| `DEFECT` | Anomalie | خلل | Defect |
| `BREAKDOWN` | Panne | عطل | Breakdown |
| `SEVERITY` | Gravité | درجة الخطورة | Severity |
| `WORK_ORDER` | Ordre de travail | أمر عمل | Work order |
| `PROPOSED` | Proposé | مقترح | Proposed |
| `APPROVED` | Approuvé | مصادق عليه | Approved |
| `WAITING_PARTS` | En attente de pièces | في انتظار قطع الغيار | Waiting for parts |
| `IN_PROGRESS` | En cours | قيد الإنجاز | In progress |
| `TO_VERIFY` | À vérifier | للتحقق | To be verified |
| `CLOSED` | Clos | مغلق | Closed |
| `CANCELLED` | Annulé | ملغى | Cancelled |
| `LABOUR` | Main-d'œuvre | اليد العاملة | Labour |
| `SPARE_PART` | Pièce de rechange | قطعة غيار | Spare part |
| `FINDING` | Constat | معاينة فنية | Finding |
| `TECHNICAL_RELEASE` | Remise en service | إعادة إلى الخدمة | Return to service |
| `REPEAT_REPAIR` | Réparation répétée | إصلاح متكرر | Repeat repair |

## 5. Décision et pilotage

| Code | Français | العربية | English |
|---|---|---|---|
| `STEERING` | Pilotage | القيادة والمتابعة | Performance |
| `CONTROL_ROOM` | Salle de contrôle | غرفة التحكم | Control room |
| `ALERT` | Alerte | تنبيه | Alert |
| `CRITICAL` / `HIGH` / `MEDIUM` / `INFO` | Critique / Haute / Moyenne / Information | حرج / مرتفع / متوسط / معلومة | Critical / High / Medium / Information |
| `ACKNOWLEDGED` | Prise en charge | تم التكفل به | Acknowledged |
| `RAISED` | Levée | تم إطلاقه | Raised |
| `SNOOZED` | Différée | مؤجَّل | Snoozed |
| `ALERT_CLOSED` | Close | مغلق | Closed |
| `REVIEWED` | Revue | تمت مراجعته | Reviewed |
| `ESCALATED` | Escaladée | مُصعَّد | Escalated |
| `FALSE_ALERT` | Fausse alerte | تنبيه خاطئ | False alert |
| `RISK_ACCEPTED` | Risque accepté | خطر مقبول | Risk accepted |
| `DECISION_CASE` | Dossier de décision | ملف القرار | Decision case |
| `EVIDENCE` | Preuve | دليل إثبات | Evidence |
| `OPTION` | Option | خيار | Option |
| `OUTCOME` | Résultat | النتيجة | Outcome |
| `KPI` | Indicateur | مؤشر | Indicator |
| `AVAILABILITY_RATE` | Taux de disponibilité | نسبة الإتاحة | Availability rate |
| `COST_PER_KM` | Coût au kilomètre | التكلفة لكل كيلومتر | Cost per kilometre |
| `CONTRACT` | Contrat | عقد | Contract |
| `WORKSITE` | Chantier | ورشة أشغال | Worksite |
| `CUSTOMER` / `SUPPLIER` | Client / Fournisseur | زبون / مورّد | Customer / Supplier |
| `CONTRACT_CONFIRMED` | Fiche confirmée (comparée au document signé) | بطاقة مؤكدة | Confirmed record |

## 6. État de la donnée

| Code | Français | العربية | English |
|---|---|---|---|
| `OBSERVED` | Observé | مرصود | Observed |
| `DECLARED` | Déclaré | مُصرَّح به | Declared |
| `CALCULATED` | Calculé | محسوب | Calculated |
| `ESTIMATED` | Estimé | تقديري | Estimated |
| `HYPOTHESIS` | Hypothèse à confirmer | فرضية للتأكيد | Assumption to confirm |
| `STALE` | Périmé | قديم | Out of date |
| `INSUFFICIENT_DATA` | Données insuffisantes | بيانات غير كافية | Insufficient data |
| `NOT_CALCULABLE` | Non calculable | غير قابل للحساب | Cannot be calculated |
| `RELIABILITY` (`HIGH` / `MEDIUM` / `LOW`) | Fiabilité (haute / moyenne / basse) | الموثوقية (عالية / متوسطة / منخفضة) | Reliability (high / medium / low) |

**Reste à écrire :** les états d'une anomalie et d'un import, dès que leurs codes sont figés à l'étape 1.

## 7. À vérifier en priorité par le relecteur arabe

- « حظيرة » pour « parc », usage courant en Algérie, plutôt que « أسطول ».
- « معاينة » sert ici à la fois à l'inspection et, avec « فنية », au constat : deux mots distincts seraient préférables.
- « القيادة والمتابعة » pour « Pilotage », à remplacer si le mot se confond avec la conduite d'un véhicule.
- Le nom du produit en arabe n'est pas choisi.
