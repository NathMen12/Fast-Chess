UPDATE groups
SET icon = 'knight'
WHERE icon IN ('crown', 'shield', 'star', 'flame', 'trophy', 'team')
  AND (icon_mime IS NULL OR icon_mime = '');
