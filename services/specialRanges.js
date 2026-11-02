export const SPECIAL_RANGES = {
  'RFC1918': {
    cidrs: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'],
    ipv6: []
  },
  'LOOPBACK': {
    cidrs: ['127.0.0.0/8'],
    ipv6: ['::1/128']
  },
  'CGNAT': {
    cidrs: ['100.64.0.0/10'],
    ipv6: []
  },
  'LINKLOCAL': {
    cidrs: ['169.254.0.0/16'],
    ipv6: ['fe80::/10']
  },
  'MULTICAST': {
    cidrs: ['224.0.0.0/4'],
    ipv6: ['ff00::/8']
  }
};
