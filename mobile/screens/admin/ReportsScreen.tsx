import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Share,
  StatusBar,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../theme/colors';
import { DataSyncManager } from '../../services/dataSync';
import { formatCurrency } from '../../utils/format';
import { buildCustomerChitSchedule } from '../../utils/customerChitSchedule';

interface DefaulterRow {
  customerId: string;
  customerName: string;
  mobile: string;
  chitId?: string;
  groupId: string;
  groupName: string;
  scheme: string;
  ticketNumber: string;
  monthNumber: number;
  monthName: string;
  dueDate: string;
  originalDue: number;
  interestCharge: number;
  revisedDue: number;
  amountPaid: number;
  amountDue: number;
  overdueDays: number;
}

export const ReportsScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const [nonPayers, setNonPayers] = useState<DefaulterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDefaulters = async () => {
    try {
      const [custs, groups, ledger, overdueRes] = await Promise.all([
        DataSyncManager.getCustomers(),
        DataSyncManager.getChitGroups().catch(() => []),
        DataSyncManager.getLedgerTransactions().catch(() => []),
        DataSyncManager.getOverdueReport().catch(() => null),
      ]);

      if (overdueRes && Array.isArray(overdueRes.items) && overdueRes.items.length > 0) {
        const mapped: DefaulterRow[] = overdueRes.items.map((it: any) => ({
          customerId: String(it.customerId || ''),
          customerName: String(it.customerName || 'Customer'),
          mobile: String(it.mobile || '—'),
          chitId: it.chitId ? String(it.chitId) : undefined,
          groupId: String(it.groupId || ''),
          groupName: String(it.groupName || it.groupId || 'General Chit Fund'),
          scheme: String(it.scheme || it.chitPlan || 'Regular'),
          ticketNumber: String(it.ticketNumber || '1'),
          monthNumber: Number(it.monthNumber || 1),
          monthName: String(it.monthName || `M${it.monthNumber || 1}`),
          dueDate: String(it.dueDate || ''),
          originalDue: Number(it.originalDue ?? it.originalAmount ?? 0),
          interestCharge: Number(it.interestCharge ?? 0),
          revisedDue: Number(it.revisedDue ?? it.dueAmount ?? it.outstandingAmount ?? it.outstandingDue ?? 0),
          amountPaid: Number(it.amountPaid ?? it.paidAmount ?? 0),
          amountDue: Number(it.outstandingDue ?? it.outstandingAmount ?? 0),
          overdueDays: Number(it.overdueDays || 1),
        }));
        setNonPayers(mapped);
        return;
      }

      const localRows: DefaulterRow[] = [];
      custs.forEach((c: any) => {
        (c.chits || []).forEach((ch: any) => {
          const matchedGrp = groups.find((g: any) => g.id === ch.groupId || g.name === ch.groupName);
          const sum = buildCustomerChitSchedule({ customer: c, chit: ch, group: matchedGrp, ledgerTransactions: ledger });
          sum.schedule.forEach((r) => {
            if (r.status === 'OVERDUE' && r.outstandingDue > 0) {
              localRows.push({
                customerId: sum.customerId,
                customerName: sum.customerName,
                mobile: sum.mobile,
                chitId: sum.chitId,
                groupId: sum.groupId,
                groupName: sum.groupName,
                scheme: sum.scheme,
                ticketNumber: sum.ticketNumber,
                monthNumber: r.monthNumber,
                monthName: r.monthName,
                dueDate: r.dueDate,
                originalDue: r.originalDue,
                interestCharge: r.interestCharge,
                revisedDue: r.revisedDue,
                amountPaid: r.amountPaid,
                amountDue: r.outstandingDue,
                overdueDays: r.overdueDays || 1,
              });
            }
          });
        });
      });
      setNonPayers(localRows);
    } catch (e) {
      console.warn('Error loading defaulters report:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchDefaulters();
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    fetchDefaulters();
  };

  const totalOutstanding = nonPayers.reduce((s, p) => s + p.amountDue, 0);

  const shareReport = async () => {
    const list = nonPayers
      .map((d, i) => `${i + 1}. ${d.customerName} (${d.mobile}) - ₹${d.amountDue}`)
      .join('\n');
    const msg = `*Jenista Chits - Overdue Dues Report*\nTotal Defaulters: ${nonPayers.length}\nTotal Outstanding: ${formatCurrency(totalOutstanding)}\n\n${list}`;
    try {
      await Share.share({ message: msg });
    } catch {}
  };

  const renderItem = ({ item }: { item: DefaulterRow }) => {
    const initial = (item.customerName || 'M').charAt(0).toUpperCase();

    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.7}
        onPress={() =>
          navigation.navigate('CustomerSchedule', {
            customer: {
              id: item.customerId,
              name: item.customerName,
              phone: item.mobile,
              mobile: item.mobile,
              status: 'ACTIVE',
            },
            chit: {
              chitId: item.chitId,
              groupId: item.groupId,
              groupName: item.groupName,
              ticketNumber: item.ticketNumber || '1',
              scheme: item.scheme || 'Regular',
            },
            groupId: item.groupId,
            groupName: item.groupName,
            openMonth: item.monthNumber,
          })
        }
      >
        <View style={styles.cardMainRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initial}</Text>
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.name}>{item.customerName}</Text>
              <Ionicons name="open-outline" size={13} color={Colors.navy.primary} />
            </View>
            <Text style={styles.contact}>
              M{item.monthNumber} ({item.monthName}) • Due {item.dueDate}
            </Text>
            <Text style={styles.schemeTag}>
              {item.groupName} ({item.scheme} #{item.ticketNumber})
            </Text>
            {item.amountPaid > 0 && (
              <Text style={{ fontSize: 10, color: Colors.success, fontWeight: '700', marginTop: 2 }}>
                Paid {formatCurrency(item.amountPaid)} of {formatCurrency(item.revisedDue)}
              </Text>
            )}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.amount}>{formatCurrency(item.amountDue)}</Text>
            <View style={styles.overdueBadge}>
              <Text style={styles.overdueBadgeText}>{item.overdueDays || 1}d OVERDUE</Text>
            </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Top Defaulters Summary Banner */}
      <View style={styles.heroBox}>
        <View>
          <Text style={styles.heroLabel}>TOTAL OVERDUE DUES</Text>
          <Text style={styles.heroAmount}>{formatCurrency(totalOutstanding)}</Text>
          <Text style={styles.heroSub}>{nonPayers.length} Overdue monthly installment{nonPayers.length === 1 ? '' : 's'}</Text>
        </View>
        <TouchableOpacity style={styles.shareBtn} onPress={shareReport} activeOpacity={0.8}>
          <Ionicons name="share-social" size={18} color="#0B1A30" />
          <Text style={styles.shareBtnText}>Share</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator size="large" color={Colors.gold.primary} />
        </View>
      ) : (
        <FlatList
          data={nonPayers}
          keyExtractor={(item, idx) => `${item.customerId}_${item.chitId || item.groupId}_${item.monthNumber}_${idx}`}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.gold.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="checkmark-done-circle" size={54} color={Colors.success} />
              <Text style={styles.emptyTitle}>Zero Overdue Accounts</Text>
              <Text style={styles.emptySub}>All customer chit installments are completely up to date!</Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  heroBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.navy.primary,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#F87171',
    letterSpacing: 1,
  },
  heroAmount: {
    fontSize: 24,
    fontWeight: '900',
    color: Colors.white,
    marginTop: 2,
    letterSpacing: -0.5,
  },
  heroSub: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.7)',
    marginTop: 2,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.gold.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 6,
    shadowColor: Colors.gold.dark,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 4,
    elevation: 2,
  },
  shareBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0B1A30',
  },
  loader: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 12,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: Colors.navy.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FFECC2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.gold.text,
  },
  name: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.text,
  },
  contact: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  schemeTag: {
    fontSize: 11,
    color: Colors.navy.secondary,
    fontWeight: '700',
    marginTop: 4,
  },
  amount: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.danger,
  },
  overdueBadge: {
    backgroundColor: Colors.dangerLight,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    marginTop: 3,
  },
  overdueBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: Colors.danger,
  },
  empty: {
    padding: 60,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.text,
    marginTop: 12,
  },
  emptySub: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
  },
});
