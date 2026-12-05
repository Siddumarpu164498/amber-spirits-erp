-- Shorter portal / role display names for Amber Spirits sign-in.
update roles set name = 'Finance' where code = 'accountant';
update roles set name = 'Stock' where code = 'stock_manager';
update roles set name = 'Sales' where code = 'cashier';
