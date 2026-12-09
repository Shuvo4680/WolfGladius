-- Demo dump with fake data only
CREATE TABLE `customers` (
  `id` int NOT NULL AUTO_INCREMENT,
  `full_name` varchar(100) NOT NULL,
  `email` varchar(120) NOT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `city` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB;

CREATE TABLE `products` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `price` decimal(10,2) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB;

CREATE TABLE `orders` (
  `id` int NOT NULL AUTO_INCREMENT,
  `customer_id` int NOT NULL,
  `product_id` int NOT NULL,
  `note` text,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_orders_customer` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`),
  CONSTRAINT `fk_orders_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
) ENGINE=InnoDB;

INSERT INTO `customers` VALUES
 (1,'Rahim Uddin','rahim.uddin@example-mail.com','01712345678','Dhaka'),
 (2,'Karima Begum','karima@sample-mail.org','+8801812345678','Chattogram'),
 (3,'John O\'Neil','john.oneil@sample-mail.org',NULL,'Khulna');
INSERT INTO `products` VALUES (1,'Cotton Panjabi',1250.00),(2,'Jamdani Saree',8900.50);
INSERT INTO `orders` VALUES
 (1,1,1,'Please call 01712345678 before delivery'),
 (2,2,2,'Gift for rahim.uddin@example-mail.com'),
 (3,3,1,NULL);
