export type DocMeta = {
  id: string // slugified title: lowercase, spaces → '-'
  label_de: string // display title in German (fallback)
  label_en?: string
  label_fr?: string
  label_it?: string
  isTechnical: boolean
}

export const docsMeta: DocMeta[] = [
  {
    id: 'configuration',
    label_de: 'Konfiguration',
    label_en: 'Configuration',
    label_fr: 'Configuration',
    label_it: 'Configurazione',
    isTechnical: false,
  },
  {
    id: 'offline',
    label_de: 'Offline arbeiten',
    label_en: 'Working offline',
    label_fr: 'Travailler hors ligne',
    label_it: 'Lavorare offline',
    isTechnical: false,
  },
  {
    id: 'offline-maps',
    label_de: 'Karten offline nutzen',
    label_en: 'Using maps offline',
    label_fr: 'Utiliser les cartes hors ligne',
    label_it: 'Usare le mappe offline',
    isTechnical: false,
  },
  {
    id: 'offline-files',
    label_de: 'Dateien offline nutzen',
    label_en: 'Using files offline',
    label_fr: 'Utiliser les fichiers hors ligne',
    label_it: 'Usare i file offline',
    isTechnical: false,
  },
  {
    id: 'histories',
    label_de: 'Geschichte',
    label_en: 'History',
    label_fr: 'Historique',
    label_it: 'Cronologia',
    isTechnical: false,
  },
  {
    id: 'quality-controls',
    label_de: 'Qualitätskontrollen',
    label_en: 'Quality Controls',
    label_fr: 'Contrôles de qualité',
    label_it: 'Controlli di qualità',
    isTechnical: false,
  },
  {
    id: 'exports',
    label_de: 'Exporte',
    label_en: 'Exports',
    label_fr: 'Exports',
    label_it: 'Esportazioni',
    isTechnical: false,
  },
  {
    id: 'ogc-api-features',
    label_de: 'Ebenen für ein GIS publizieren',
    label_en: 'Publishing layers for a GIS',
    label_fr: 'Publier des couches pour un SIG',
    label_it: 'Pubblicare livelli per un GIS',
    isTechnical: false,
  },
  {
    id: 'user-accounts',
    label_de: 'Benutzerkonten',
    label_en: 'User Accounts',
    label_fr: 'Comptes Utilisateurs',
    label_it: 'Account Utente',
    isTechnical: false,
  },
  {
    id: 'pricing',
    label_de: 'Preise',
    label_en: 'Pricing',
    label_fr: 'Tarification',
    label_it: 'Prezzi',
    isTechnical: false,
  },
  {
    id: 'user-roles',
    label_de: 'Benutzer-Rollen',
    label_en: 'User Roles',
    label_fr: 'Rôles Utilisateurs',
    label_it: 'Ruoli Utente',
    isTechnical: false,
  },
  {
    id: 'open-source',
    label_de: 'Open Source',
    label_en: 'Open Source',
    label_fr: 'Open Source',
    label_it: 'Open Source',
    isTechnical: false,
  },
  {
    id: 'issues',
    label_de: 'Rückmeldungen und Fehler',
    label_en: 'Feedback and Issues',
    label_fr: 'Commentaires et problèmes',
    label_it: 'Feedback e problemi',
    isTechnical: false,
  },
  {
    id: 'privacy-policy',
    label_de: 'Datenschutzerklärung',
    label_en: 'Privacy Policy',
    label_fr: 'Politique de confidentialité',
    label_it: 'Informativa sulla privacy',
    isTechnical: false,
  },
  {
    id: 'technical-requirements',
    label_de: 'Technische Anforderungen',
    label_en: 'Technical Requirements',
    label_fr: 'Exigences techniques',
    label_it: 'Requisiti tecnici',
    isTechnical: false,
  },
  {
    id: 'technologies',
    label_de: 'Verwendete Technologien',
    label_en: 'Used Technologies',
    label_fr: 'Technologies utilisées',
    label_it: 'Tecnologie utilizzate',
    isTechnical: true,
  },
]
